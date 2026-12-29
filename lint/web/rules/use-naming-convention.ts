// Port of Biome's useNamingConvention (oxlint JS plugin).
// Default conventions only, with Biome's defaults `strictCase: true` and `requireAscii: true`.
// Option `skip`: declaration kinds whose default check is off, among `globalConst` and `objectLiteralMember`.
import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';
const LOOSE = { camelCase: /^[a-z][a-zA-Z0-9]*$/u, PascalCase: /^[A-Z][a-zA-Z0-9]*$/u };
const CASES = {
  camelCase: (name: string) => LOOSE.camelCase.test(name) && !/[A-Z]{2}/u.test(name),
  PascalCase: (name: string) => LOOSE.PascalCase.test(name) && !/[A-Z]{2}/u.test(name),
  CONSTANT_CASE: (name: string) => /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/u.test(name),
  UPPERCASE: (name: string) => /^[A-Z][A-Z0-9]*$/u.test(name),
};
type Format = keyof typeof CASES;
// A name to check: an identifier, or a string or numeric key carrying its text as `name`.
type Named = ESTree.Span & { name: string; parent: ESTree.Node };
const CAMEL: Format[] = ['camelCase'];
const CAMEL_PASCAL: Format[] = ['camelCase', 'PascalCase'];
const CAMEL_CONSTANT: Format[] = ['camelCase', 'CONSTANT_CASE'];
const CAMEL_PASCAL_CONSTANT: Format[] = ['camelCase', 'PascalCase', 'CONSTANT_CASE'];
const PASCAL: Format[] = ['PascalCase'];
const LOOP_HEADS = new Set([
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'ExportNamedDeclaration',
]);

// Module, script and namespace level; Biome also counts declarations in the head of a loop at that level.
function isGlobal(declaration: ESTree.Node) {
  let parent: ESTree.Node | null = declaration.parent;
  while (parent && LOOP_HEADS.has(parent.type)) {
    parent = parent.parent;
  }
  return parent?.type === 'Program' || parent?.type === 'TSModuleBlock';
}

// Declarations inside `declare module "name"` and `declare global`, including nested namespaces, are ignored.
function inExternalModule(node: Named) {
  for (let current: ESTree.Node | null = node.parent; current; current = current.parent) {
    if (
      current.type === 'TSModuleDeclaration' &&
      (current.id.type === 'Literal' || current.kind === 'global')
    ) {
      return true;
    }
  }
  return false;
}

// Binding identifiers of a pattern; shorthand destructured properties are ignored.
function bindings(
  pattern: ESTree.ParamPattern | ESTree.BindingRestElement | null,
): ESTree.BindingIdentifier[] {
  switch (pattern?.type) {
    case 'Identifier':
      return [pattern];
    case 'AssignmentPattern':
      return bindings(pattern.left);
    case 'RestElement':
      return bindings(pattern.argument);
    case 'ArrayPattern':
      return pattern.elements.flatMap(bindings);
    case 'ObjectPattern':
      return pattern.properties.flatMap((p) => {
        if (p.type !== 'Property') {
          return bindings(p);
        }
        return p.shorthand ? [] : bindings(p.value);
      });
    case 'TSParameterProperty':
      return bindings(pattern.parameter);
    default:
      return [];
  }
}

// Identifier names, and string or numeric keys that Biome treats as names; other keys are ignored.
function memberName(node: Pick<ESTree.MethodDefinition, 'key' | 'computed'>): Named | undefined {
  const { key } = node;
  if (node.computed) {
    return undefined;
  }
  if (key.type === 'Identifier' || key.type === 'PrivateIdentifier') {
    return key;
  }
  if (key.type !== 'Literal') {
    return undefined;
  }
  if (
    typeof key.value === 'string' &&
    /^[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u.test(key.value)
  ) {
    return { ...key, name: key.value };
  }
  return typeof key.value === 'number' && key.raw !== null && key.raw.includes('.')
    ? { ...key, name: key.raw }
    : undefined;
}

export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [
      {
        type: 'object',
        properties: {
          skip: { type: 'array', items: { enum: ['globalConst', 'objectLiteralMember'] } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      convention: 'This {{kind}} name should be in {{formats}}.',
      strictCase:
        'Two consecutive uppercase characters are not allowed in {{format}} because strictCase is set to `true`.',
      ascii: 'This declaration name should be in ASCII because requireAscii is set to `true`.',
    },
  },
  create(context) {
    const [options] = context.options;
    const skipOption =
      options && typeof options === 'object' && !Array.isArray(options)
        ? options['skip']
        : undefined;
    const skip = new Set(Array.isArray(skipOption) ? skipOption : []);
    const { sourceCode } = context;

    function isUnused(identifier: Named, declaration: ESTree.Node) {
      const variable = sourceCode
        .getDeclaredVariables(declaration)
        .find((v) => v.name === identifier.name);
      return variable !== undefined && variable.references.every((r) => r.init);
    }

    function check(
      identifier: Named | undefined,
      kind: string,
      formats: Format[],
      declaration?: ESTree.Node,
    ) {
      if (!identifier || inExternalModule(identifier)) {
        return;
      }
      const { name } = identifier;
      const trimmed = name.replaceAll(/^[_$]+|[_$]+$/gu, '');
      if (!trimmed) {
        return;
      }
      if (name.startsWith('_') && declaration && isUnused(identifier, declaration)) {
        return;
      }
      if (!/^[!-~]*$/u.test(trimmed)) {
        context.report({ node: identifier, messageId: 'ascii' });
        return;
      }
      if (formats.some((f) => CASES[f](trimmed))) {
        return;
      }
      const loose =
        /[a-z]/u.test(trimmed) &&
        formats.find((f) => (f === 'camelCase' || f === 'PascalCase') && LOOSE[f].test(trimmed));
      if (loose) {
        context.report({ node: identifier, messageId: 'strictCase', data: { format: loose } });
      } else {
        context.report({
          node: identifier,
          messageId: 'convention',
          data: { kind, formats: formats.join(' or ') },
        });
      }
    }

    function checkParams(fn: ESTree.Function | ESTree.ArrowFunctionExpression) {
      for (const param of fn.params) {
        if (param.type === 'TSParameterProperty') {
          if (!param.override) {
            for (const id of bindings(param)) {
              check(id, 'class property', CAMEL, fn);
            }
          }
        } else {
          for (const id of bindings(param)) {
            check(id, 'function parameter', CAMEL_PASCAL, fn);
          }
        }
      }
    }

    return {
      VariableDeclaration(node) {
        const global = isGlobal(node);
        if (global && node.kind === 'const' && skip.has('globalConst')) {
          return;
        }
        const constant = global && (node.kind === 'const' || node.kind === 'var');
        const plain = node.kind.includes('using') ? CAMEL : CAMEL_PASCAL;
        const formats = constant ? CAMEL_PASCAL_CONSTANT : plain;
        const kind = constant ? `global ${node.kind}` : node.kind;
        for (const declarator of node.declarations) {
          for (const id of bindings(declarator.id)) {
            check(id, kind, formats, declarator);
          }
        }
      },
      'FunctionDeclaration, FunctionExpression, ArrowFunctionExpression, TSDeclareFunction'(
        node: ESTree.Function | ESTree.ArrowFunctionExpression,
      ) {
        if (node.id) {
          const global = node.type !== 'FunctionExpression' && isGlobal(node);
          check(
            node.id,
            global ? 'global function' : 'function',
            global ? [...CAMEL_PASCAL, 'UPPERCASE'] : CAMEL_PASCAL,
            node,
          );
        }
        checkParams(node);
      },
      CatchClause(node) {
        for (const id of bindings(node.param)) {
          check(id, 'catch parameter', CAMEL, node);
        }
      },
      'ClassDeclaration, ClassExpression'(node: ESTree.Class) {
        if (node.id) {
          check(node.id, 'class', PASCAL, node);
        }
      },
      'MethodDefinition, PropertyDefinition, AccessorProperty, TSAbstractMethodDefinition, TSAbstractPropertyDefinition'(
        node: ESTree.MethodDefinition | ESTree.PropertyDefinition | ESTree.AccessorProperty,
      ) {
        const methodKind =
          node.type === 'MethodDefinition' || node.type === 'TSAbstractMethodDefinition'
            ? node.kind
            : undefined;
        if (node.override || methodKind === 'constructor') {
          return;
        }
        const isStaticValue =
          node.static && (node.type !== 'MethodDefinition' || methodKind === 'get');
        const kind = methodKind
          ? { get: 'class getter', set: 'class setter', method: 'class method' }[methodKind]
          : 'class property';
        check(memberName(node), kind, isStaticValue ? CAMEL_CONSTANT : CAMEL);
      },
      'TSInterfaceDeclaration, TSTypeAliasDeclaration, TSEnumDeclaration'(
        node:
          ESTree.TSInterfaceDeclaration | ESTree.TSTypeAliasDeclaration | ESTree.TSEnumDeclaration,
      ) {
        const kind = {
          TSInterfaceDeclaration: 'interface',
          TSTypeAliasDeclaration: 'type alias',
          TSEnumDeclaration: 'enum',
        };
        check(node.id, kind[node.type], PASCAL);
      },
      TSEnumMember(node) {
        if (node.id.type === 'Identifier') {
          check(node.id, 'enum member', PASCAL);
        }
      },
      TSTypeParameter(node) {
        check(node.name, 'type parameter', PASCAL);
      },
      TSPropertySignature(node) {
        check(memberName(node), 'property', node.readonly ? CAMEL_CONSTANT : CAMEL);
      },
      TSMethodSignature(node) {
        const kinds: Partial<Record<string, string>> = { get: 'getter', set: 'setter' };
        const kind = kinds[node.kind] ?? 'method';
        check(memberName(node), kind, node.kind === 'get' ? CAMEL_CONSTANT : CAMEL);
      },
      TSIndexSignature(node) {
        for (const param of node.parameters) {
          check(param, 'index parameter', CAMEL);
        }
      },
      'TSFunctionType, TSConstructorType, TSCallSignatureDeclaration, TSConstructSignatureDeclaration, TSMethodSignature, TSEmptyBodyFunctionExpression'(
        node:
          | ESTree.TSFunctionType
          | ESTree.TSConstructorType
          | ESTree.TSCallSignatureDeclaration
          | ESTree.TSConstructSignatureDeclaration
          | ESTree.TSMethodSignature
          | ESTree.Function,
      ) {
        for (const param of node.params) {
          for (const id of bindings(param)) {
            check(id, 'function parameter', CAMEL_PASCAL);
          }
        }
      },
      Property(node) {
        if (node.parent.type !== 'ObjectExpression' || skip.has('objectLiteralMember')) {
          return;
        }
        const kinds: Partial<Record<string, string>> = {
          get: 'object getter',
          set: 'object setter',
        };
        const kind = kinds[node.kind] ?? (node.method ? 'object method' : 'object property');
        check(memberName(node), kind, CAMEL);
      },
      ImportNamespaceSpecifier(node) {
        check(node.local, 'import namespace', CAMEL_PASCAL);
      },
      ImportDefaultSpecifier(node) {
        check(node.local, 'import alias', CAMEL_PASCAL_CONSTANT);
      },
      ImportSpecifier(node) {
        if (node.imported.type === 'Identifier' && node.imported.name !== node.local.name) {
          check(node.local, 'import alias', CAMEL_PASCAL_CONSTANT);
        }
      },
      ExportSpecifier(node) {
        if (
          node.exported.type === 'Identifier' &&
          node.exported.name !== (node.local.type === 'Identifier' ? node.local.name : undefined) &&
          node.exported.name !== 'default'
        ) {
          check(node.exported, 'export alias', CAMEL_PASCAL_CONSTANT);
        }
      },
      ExportAllDeclaration(node) {
        if (node.exported?.type === 'Identifier') {
          check(node.exported, 'export namespace', CAMEL_PASCAL);
        }
      },
      TSModuleDeclaration(node) {
        if (node.id.type === 'Identifier' && node.kind !== 'global') {
          check(node.id, 'namespace', CAMEL_PASCAL);
        }
      },
    };
  },
});
