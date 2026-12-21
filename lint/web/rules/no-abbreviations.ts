// Web app rule (oxlint JS plugin). Port of the Biome plugin no-abbreviations.grit: declared names,
// object and class member names, and private names must not abbreviate words.
import { defineRule, type ESTree } from '@oxlint/plugins';
const abbreviations =
  'gh|cfg|conf|src|pkg|pkgs|ctx|rec|ev|evt|msg|err|req|res|btn|idx|num|val|str|obj|arr|fn|cb|el|elem|tmp|desc|prev|cur|curr';
const capitalized = abbreviations.replaceAll(
  /(^|\|)(\w)/gu,
  (_, bar, letter) => bar + letter.toUpperCase(),
);
const abbreviated = [
  new RegExp(`^#?(?:${abbreviations})(?:[A-Z0-9_$].*)?$`, 'u'),
  new RegExp(`^#?.*[a-z0-9](?:${capitalized})(?:[A-Z0-9_$].*)?$`, 'u'),
  new RegExp(`^#?(?:.*_)?(?:${abbreviations.toUpperCase()})(?:_.*)?$`, 'u'),
  new RegExp(`^#?.*_(?:${abbreviations})(?:_.*)?$`, 'u'),
];
// Names fixed by an outside API.
const allowed = /^(?:src|queryFn|mutationFn|scrollPrev|canScrollPrev)$/u;

type Named =
  | ESTree.BindingIdentifier
  | ESTree.IdentifierName
  | ESTree.PrivateIdentifier
  | ESTree.StringLiteral;
type Member =
  | ESTree.ObjectProperty
  | ESTree.ObjectMethodProperty
  | ESTree.MethodDefinition
  | ESTree.PropertyDefinition
  | ESTree.AccessorProperty
  | ESTree.TSPropertySignature
  | ESTree.TSMethodSignature;

const patternNames = (
  pattern: ESTree.ParamPattern | ESTree.BindingRestElement | null | undefined,
): ESTree.BindingIdentifier[] => {
  switch (pattern?.type) {
    case 'Identifier':
      return [pattern];
    case 'AssignmentPattern':
      return patternNames(pattern.left);
    case 'RestElement':
      return patternNames(pattern.argument);
    case 'ArrayPattern':
      return pattern.elements.flatMap(patternNames);
    case 'ObjectPattern':
      return pattern.properties.flatMap((property) =>
        patternNames(property.type === 'RestElement' ? property : property.value),
      );
    case 'TSParameterProperty':
      return patternNames(pattern.parameter);
    default:
      return [];
  }
};

const memberName = (node: Member): Named[] => {
  if (node.computed) {
    return [];
  }
  const { key } = node;
  return key.type === 'Identifier' ||
    key.type === 'PrivateIdentifier' ||
    (key.type === 'Literal' && typeof key.value === 'string')
    ? [key]
    : [];
};

const nameOf = (node: Named) => {
  if (node.type === 'PrivateIdentifier') {
    return `#${node.name}`;
  }
  return node.type === 'Literal' ? node.value : node.name;
};

export default defineRule({
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      abbreviation:
        'Do not abbreviate names. Write the full word: gh -> github, cfg -> config, src -> sources, pkg -> packageName, ctx -> context, err -> error, msg -> message. Names fixed by an outside API (src, queryFn, scrollPrev) are allowed.',
    },
  },
  create(context) {
    const check = (nodes: Named[], isMember = false) => {
      for (const node of nodes) {
        const name = nameOf(node);
        if (allowed.test(name) || (isMember && name === 'prev')) {
          continue;
        }
        if (abbreviated.some((pattern) => pattern.test(name))) {
          context.report({ node, messageId: 'abbreviation' });
        }
      }
    };
    const functionNames = (node: ESTree.Function | ESTree.ArrowFunctionExpression) =>
      check([...(node.id ? [node.id] : []), ...node.params.flatMap(patternNames)]);
    return {
      VariableDeclarator: (node) => check(patternNames(node.id)),
      FunctionDeclaration: functionNames,
      FunctionExpression: functionNames,
      ArrowFunctionExpression: functionNames,
      TSDeclareFunction: functionNames,
      CatchClause: (node) => check(patternNames(node.param)),
      'ClassDeclaration, ClassExpression': (node: ESTree.Class) => check(node.id ? [node.id] : []),
      'TSTypeAliasDeclaration, TSInterfaceDeclaration, TSEnumDeclaration': (
        node:
          ESTree.TSTypeAliasDeclaration | ESTree.TSInterfaceDeclaration | ESTree.TSEnumDeclaration,
      ) => check([node.id]),
      TSModuleDeclaration: (node) => check(node.id.type === 'Identifier' ? [node.id] : []),
      TSEnumMember: (node) => check(node.id.type === 'Identifier' ? [node.id] : []),
      TSTypeParameter: (node) => check(node.name.type === 'Identifier' ? [node.name] : []),
      'Property, MethodDefinition, PropertyDefinition, AccessorProperty, TSPropertySignature, TSMethodSignature, TSAbstractMethodDefinition, TSAbstractPropertyDefinition':
        (node: Member) => {
          // A shorthand property is a reference, or a binding that patternNames already checks.
          if (node.type === 'Property' && node.shorthand) {
            return;
          }
          check(memberName(node), true);
        },
    };
  },
});
