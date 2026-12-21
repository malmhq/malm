// Web app rule (oxlint JS plugin). Port of the Biome plugin no-abbreviations.grit: declared names,
// object and class member names, and private names must not abbreviate words.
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

const patternNames = (pattern) => {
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

const memberName = (node) => {
  if (node.computed) {
    return [];
  }
  return node.key.type === 'Identifier' ||
    node.key.type === 'PrivateIdentifier' ||
    (node.key.type === 'Literal' && typeof node.key.value === 'string')
    ? [node.key]
    : [];
};

const nameOf = (node) =>
  node.type === 'PrivateIdentifier' ? `#${node.name}` : (node.name ?? String(node.value));

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      abbreviation:
        'Do not abbreviate names. Write the full word: gh -> github, cfg -> config, src -> sources, pkg -> packageName, ctx -> context, err -> error, msg -> message. Names fixed by an outside API (src, queryFn, scrollPrev) are allowed.',
    },
  },
  create(context) {
    const check = (nodes, isMember = false) => {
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
    const functionNames = (node) =>
      check([node.id, ...node.params.flatMap(patternNames)].filter(Boolean));
    return {
      VariableDeclarator: (node) => check(patternNames(node.id)),
      FunctionDeclaration: functionNames,
      FunctionExpression: functionNames,
      ArrowFunctionExpression: functionNames,
      TSDeclareFunction: functionNames,
      CatchClause: (node) => check(patternNames(node.param)),
      'ClassDeclaration, ClassExpression': (node) => check([node.id].filter(Boolean)),
      'TSTypeAliasDeclaration, TSInterfaceDeclaration, TSEnumDeclaration': (node) =>
        check([node.id]),
      TSModuleDeclaration: (node) => check(node.id.type === 'Identifier' ? [node.id] : []),
      TSEnumMember: (node) => check(node.id.type === 'Identifier' ? [node.id] : []),
      TSTypeParameter: (node) => check(node.name.type === 'Identifier' ? [node.name] : []),
      'Property, MethodDefinition, PropertyDefinition, AccessorProperty, TSPropertySignature, TSMethodSignature, TSAbstractMethodDefinition, TSAbstractPropertyDefinition':
        (node) => {
          // A shorthand property is a reference, or a binding that patternNames already checks.
          if (node.type === 'Property' && node.shorthand) {
            return;
          }
          check(memberName(node), true);
        },
    };
  },
};
