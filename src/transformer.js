import traverseModule from "@babel/traverse";
import * as t from "@babel/types";

const traverse = traverseModule.default ?? traverseModule;
const HOOK_NAMES = new Set([
  "useState",
  "useEffect",
  "useRef",
  "useReducer",
  "useMemo",
  "useCallback",
  "useContext",
]);

export function transform(ast) {
  const output = [];

  function addComponent(name, jsxNode, preStatements = [], hooksUsed = [], params = "") {
    if (!name || !jsxNode) return;
    const bodyLines = buildComponentBody(jsxNode, preStatements);
    if (bodyLines.length === 0) return;
    output.push({ name, bodyLines, hooksUsed, params });
  }

  traverse(ast, {
    FunctionDeclaration(path) {
      const name = path.node.id?.name;
      const result = findReturnedJSX(path.node);
      const hooksUsed = collectHookNames(path.node);
      const params = printFunctionParams(path.node);
      addComponent(name, result?.jsxNode, result?.preStatements, hooksUsed, params);
    },
    VariableDeclarator(path) {
      if (!t.isIdentifier(path.node.id)) return;
      const name = path.node.id.name;
      const init = unwrapComponentFunction(path.node.init);
      if (!init) return;
      const result = findReturnedJSX(init);
      const hooksUsed = collectHookNames(init);
      const params = printFunctionParams(init);
      addComponent(name, result?.jsxNode, result?.preStatements, hooksUsed, params);
    },
  });

  const hooksUsed = new Set();
  for (const comp of output) {
    if (!comp || !Array.isArray(comp.hooksUsed)) continue;
    for (const hook of comp.hooksUsed) hooksUsed.add(hook);
  }

  return { components: output, hooksUsed: Array.from(hooksUsed) };
}

function unwrapComponentFunction(node) {
  if (t.isArrowFunctionExpression(node) || t.isFunctionExpression(node)) {
    return node;
  }
  if (t.isCallExpression(node)) {
    const callee = node.callee;
    const isMemo =
      (t.isMemberExpression(callee) &&
        t.isIdentifier(callee.object, { name: "React" }) &&
        t.isIdentifier(callee.property, { name: "memo" })) ||
      t.isIdentifier(callee, { name: "memo" });
    const firstArg = node.arguments[0];
    if (isMemo && (t.isArrowFunctionExpression(firstArg) || t.isFunctionExpression(firstArg))) {
      return firstArg;
    }
  }
  return null;
}

function printFunctionParams(fnNode) {
  if (!fnNode || !Array.isArray(fnNode.params)) return "";
  return fnNode.params.map((param) => printPattern(param)).join(", ");
}

function findReturnedJSX(fnNode) {
  const preStatements = [];

  if (t.isArrowFunctionExpression(fnNode)) {
    if (t.isJSXElement(fnNode.body) || t.isJSXFragment(fnNode.body)) {
      return { jsxNode: fnNode.body, preStatements };
    }
  }

  if (t.isFunctionDeclaration(fnNode) || t.isFunctionExpression(fnNode) || t.isArrowFunctionExpression(fnNode)) {
    if (!t.isBlockStatement(fnNode.body)) return null;

    for (const stmt of fnNode.body.body) {
      if (t.isReturnStatement(stmt)) {
        const arg = stmt.argument;
        if (t.isJSXElement(arg) || t.isJSXFragment(arg)) {
          return { jsxNode: arg, preStatements };
        }
      } else {
        preStatements.push(stmt);
      }
    }
  }

  return null;
}

function buildComponentBody(jsxNode, preStatements) {
  const lines = [];
  lines.push(...printStatementLines(preStatements, 1));
  emitJSX(jsxNode, "root", 1, lines);
  lines.push(`${indent(1)}return root;`);
  return lines;
}

function emitJSX(node, varName, level, lines) {
  if (t.isJSXFragment(node)) {
    lines.push(`${indent(level)}const ${varName} = document.createDocumentFragment();`);
    emitChildren(node.children, varName, level, lines);
    return;
  }

  if (!t.isJSXElement(node)) return;

  const tagName = getJSXName(node.openingElement.name);
  if (isComponentTag(tagName)) {
    const propsExpr = buildPropsExpression(node.openingElement.attributes, node.children, level);
    lines.push(`${indent(level)}const ${varName} = __renderComponent(${tagName}, ${propsExpr});`);
    return;
  }

  lines.push(`${indent(level)}const ${varName} = document.createElement("${tagName}");`);

  for (const attr of node.openingElement.attributes) {
    if (t.isJSXSpreadAttribute(attr)) continue;
    if (!t.isJSXIdentifier(attr.name)) continue;
    const rawName = attr.name.name;
    const attrName = normalizeAttributeName(rawName);

    if (rawName.startsWith("on") && rawName.length > 2) {
      const event = rawName.slice(2).toLowerCase();
      const handler = attr.value
        ? printExpression(getExpressionValue(attr.value))
        : "function(){}";
      lines.push(`${indent(level)}__addEventListener(${varName}, "${event}", ${handler});`);
      continue;
    }

    if (!attr.value) {
      lines.push(`${indent(level)}${varName}.setAttribute("${attrName}", "");`);
      continue;
    }

    if (t.isStringLiteral(attr.value)) {
      if (attrName === "style") {
        lines.push(
          `${indent(level)}__setStyle(${varName}, ${printLiteral(attr.value.value)});`
        );
      } else {
        lines.push(
          `${indent(level)}__setAttribute(${varName}, "${attrName}", ${printLiteral(attr.value.value)});`
        );
      }
      continue;
    }

    if (t.isJSXExpressionContainer(attr.value)) {
      const expr = attr.value.expression;
      if (attrName === "style") {
        lines.push(`${indent(level)}__setStyle(${varName}, ${printExpression(expr)});`);
      } else {
        lines.push(
          `${indent(level)}__setAttribute(${varName}, "${attrName}", ${printExpression(expr)});`
        );
      }
    }
  }

  emitChildren(node.children, varName, level, lines);
}

function emitChildren(children, varName, level, lines) {
  let index = 0;

  for (const child of children) {
    const childVar = `${varName}_${index}`;

    if (t.isJSXText(child)) {
      const text = normalizeText(child.value);
      if (text) {
        lines.push(`${indent(level)}__appendChild(${varName}, ${printLiteral(text)});`);
      }
      index += 1;
      continue;
    }

    if (t.isJSXElement(child) || t.isJSXFragment(child)) {
      emitJSX(child, childVar, level, lines);
      lines.push(`${indent(level)}__appendChild(${varName}, ${childVar});`);
      index += 1;
      continue;
    }

    if (t.isJSXExpressionContainer(child)) {
      const expr = child.expression;
      if (!t.isJSXEmptyExpression(expr)) {
        lines.push(`${indent(level)}__appendChild(${varName}, ${printExpression(expr)});`);
      }
      index += 1;
    }
  }
}

function getJSXName(nameNode) {
  if (t.isJSXIdentifier(nameNode)) return nameNode.name;
  if (t.isJSXMemberExpression(nameNode)) {
    return `${getJSXName(nameNode.object)}.${getJSXName(nameNode.property)}`;
  }
  return "div";
}

function isComponentTag(tagName) {
  return Boolean(tagName && tagName[0] === tagName[0].toUpperCase());
}

function buildPropsExpression(attributes, children, level) {
  const props = [];

  for (const attr of attributes) {
    if (t.isJSXSpreadAttribute(attr)) {
      props.push(`...${printExpression(attr.argument)}`);
      continue;
    }
    if (!t.isJSXIdentifier(attr.name)) continue;
    const name = attr.name.name;
    if (!attr.value) {
      props.push(`${name}: true`);
      continue;
    }
    if (t.isStringLiteral(attr.value)) {
      props.push(`${name}: ${printLiteral(attr.value.value)}`);
      continue;
    }
    if (t.isJSXExpressionContainer(attr.value)) {
      const expr = attr.value.expression;
      if (!t.isJSXEmptyExpression(expr)) {
        props.push(`${name}: ${printExpression(expr)}`);
      }
    }
  }

  const childrenExpr = buildChildrenProp(children, level);
  if (childrenExpr) {
    props.push(`children: ${childrenExpr}`);
  }

  if (props.length === 0) return "{}";
  return `{ ${props.join(", ")} }`;
}

function buildChildrenProp(children, level) {
  const childExprs = [];
  for (const child of children) {
    const expr = printChildExpression(child, level);
    if (expr) childExprs.push(expr);
  }
  if (childExprs.length === 0) return "";
  if (childExprs.length === 1) return childExprs[0];
  return `[${childExprs.join(", ")}]`;
}

function printChildExpression(child, level) {
  if (t.isJSXText(child)) {
    const text = normalizeText(child.value);
    return text ? printLiteral(text) : "";
  }
  if (t.isJSXElement(child) || t.isJSXFragment(child)) {
    return printJSXAsExpression(child, level);
  }
  if (t.isJSXExpressionContainer(child)) {
    const expr = child.expression;
    if (t.isJSXEmptyExpression(expr)) return "";
    return printExpression(expr);
  }
  return "";
}

function printJSXAsExpression(node, level) {
  const lines = [];
  emitJSX(node, "jsx_node", level + 1, lines);
  lines.push(`${indent(level + 1)}return jsx_node;`);
  return `(() => {\n${lines.join("\n")}\n${indent(level)}})()`;
}

function normalizeAttributeName(name) {
  if (name === "className") return "class";
  if (name === "htmlFor") return "for";
  return name;
}

function getExpressionValue(valueNode) {
  if (t.isJSXExpressionContainer(valueNode)) {
    return valueNode.expression;
  }
  if (t.isStringLiteral(valueNode)) {
    return valueNode;
  }
  return null;
}

function printExpression(expr, level = 0) {
  if (!expr) return "undefined";
  if (t.isArrowFunctionExpression(expr) || t.isFunctionExpression(expr)) {
    return printFunctionExpression(expr);
  }
  if (t.isIdentifier(expr)) return expr.name;
  if (t.isStringLiteral(expr)) return printLiteral(expr.value);
  if (t.isNumericLiteral(expr)) return String(expr.value);
  if (t.isBooleanLiteral(expr)) return String(expr.value);
  if (t.isNullLiteral(expr)) return "null";
  if (t.isJSXElement(expr) || t.isJSXFragment(expr)) return printJSXAsExpression(expr, level);
  if (
    (typeof t.isTSAsExpression === "function" && t.isTSAsExpression(expr)) ||
    (typeof t.isTSTypeAssertion === "function" && t.isTSTypeAssertion(expr))
  ) {
    return printExpression(expr.expression, level);
  }
  if (typeof t.isTSNonNullExpression === "function" && t.isTSNonNullExpression(expr)) {
    return printExpression(expr.expression, level);
  }
  if (typeof t.isTypeCastExpression === "function" && t.isTypeCastExpression(expr)) {
    return printExpression(expr.expression, level);
  }
  if (t.isCallExpression(expr)) return printCallExpression(expr);
  if (t.isMemberExpression(expr)) return printMemberExpression(expr);
  if (typeof t.isOptionalMemberExpression === "function" && t.isOptionalMemberExpression(expr)) {
    return printOptionalMemberExpression(expr);
  }
  if (typeof t.isOptionalCallExpression === "function" && t.isOptionalCallExpression(expr)) {
    return printOptionalCallExpression(expr);
  }
  if (t.isTemplateLiteral(expr)) return printTemplateLiteral(expr);
  if (t.isArrayExpression(expr)) return printArrayExpression(expr);
  if (t.isObjectExpression(expr)) return printObjectExpression(expr);
  if (t.isUnaryExpression(expr)) return `${expr.operator}${printExpression(expr.argument)}`;
  if (t.isUpdateExpression(expr)) {
    return expr.prefix
      ? `${expr.operator}${printExpression(expr.argument)}`
      : `${printExpression(expr.argument)}${expr.operator}`;
  }
  if (t.isBinaryExpression(expr) || t.isLogicalExpression(expr)) {
    return `${printExpression(expr.left)} ${expr.operator} ${printExpression(expr.right)}`;
  }
  if (t.isConditionalExpression(expr)) {
    return `${printExpression(expr.test)} ? ${printExpression(expr.consequent)} : ${printExpression(expr.alternate)}`;
  }

  return "undefined";
}

function printFunctionExpression(expr) {
  const params = expr.params.map((param) => printPattern(param)).join(", ");
  if (t.isBlockStatement(expr.body)) {
    const bodyLines = printStatementLines(expr.body.body, 1);
    return `function (${params}) {\n${bodyLines.join("\n")}\n}`;
  }

  return `function (${params}) { return ${printExpression(expr.body)}; }`;
}

function printPattern(param) {
  if (t.isIdentifier(param)) return param.name;
  if (t.isAssignmentPattern(param)) {
    return `${printPattern(param.left)} = ${printExpression(param.right)}`;
  }
  if (t.isArrayPattern(param)) {
    const parts = param.elements.map((el) => (el ? printPattern(el) : ""));
    return `[${parts.join(", ")}]`;
  }
  if (t.isObjectPattern(param)) {
    const props = param.properties.map((prop) => {
      if (t.isObjectProperty(prop)) {
        const key = t.isIdentifier(prop.key) ? prop.key.name : printExpression(prop.key);
        const value = printPattern(prop.value);
        if (prop.shorthand && t.isIdentifier(prop.value) && prop.value.name === key) {
          return key;
        }
        return `${key}: ${value}`;
      }
      if (t.isRestElement(prop)) {
        return `...${printPattern(prop.argument)}`;
      }
      return "";
    });
    return `{ ${props.filter(Boolean).join(", ")} }`;
  }
  if (t.isRestElement(param)) return `...${printPattern(param.argument)}`;
  return "param";
}

function printStatements(statements) {
  if (!statements || statements.length === 0) return "";

  const parts = [];
  for (const stmt of statements) {
    if (t.isExpressionStatement(stmt)) {
      parts.push(`${printExpression(stmt.expression)};`);
      continue;
    }
    if (t.isReturnStatement(stmt)) {
      parts.push(`return ${printExpression(stmt.argument)};`);
      continue;
    }
    if (t.isVariableDeclaration(stmt)) {
      const decls = stmt.declarations.map((decl) => {
        const name = printPattern(decl.id);
        const init = decl.init ? ` = ${printExpression(decl.init)}` : "";
        return `${name}${init}`;
      });
      parts.push(`${stmt.kind} ${decls.join(", ")};`);
    }
  }

  return ` ${parts.join(" ")}`;
}

function printStatementLines(statements, level) {
  if (!statements || statements.length === 0) return [];
  const lines = [];

  for (const stmt of statements) {
    if (t.isExpressionStatement(stmt)) {
      lines.push(`${indent(level)}${printExpression(stmt.expression)};`);
      continue;
    }
    if (t.isReturnStatement(stmt)) {
      lines.push(`${indent(level)}return ${printExpression(stmt.argument)};`);
      continue;
    }
    if (t.isVariableDeclaration(stmt)) {
      const decls = stmt.declarations.map((decl) => {
        const name = printPattern(decl.id);
        const init = decl.init ? ` = ${printExpression(decl.init)}` : "";
        return `${name}${init}`;
      });
      lines.push(`${indent(level)}${stmt.kind} ${decls.join(", ")};`);
      continue;
    }
    if (t.isIfStatement(stmt)) {
      lines.push(`${indent(level)}if (${printExpression(stmt.test)}) {`);
      lines.push(...printStatementLines(asStatementList(stmt.consequent), level + 1));
      lines.push(`${indent(level)}}`);
      if (stmt.alternate) {
        if (t.isIfStatement(stmt.alternate)) {
          lines.push(`${indent(level)}else ` + printInlineIf(stmt.alternate));
        } else {
          lines.push(`${indent(level)}else {`);
          lines.push(...printStatementLines(asStatementList(stmt.alternate), level + 1));
          lines.push(`${indent(level)}}`);
        }
      }
      continue;
    }
    if (t.isSwitchStatement(stmt)) {
      lines.push(`${indent(level)}switch (${printExpression(stmt.discriminant)}) {`);
      for (const switchCase of stmt.cases) {
        const label = switchCase.test
          ? `case ${printExpression(switchCase.test)}:`
          : "default:";
        lines.push(`${indent(level + 1)}${label}`);
        lines.push(...printStatementLines(switchCase.consequent, level + 2));
      }
      lines.push(`${indent(level)}}`);
      continue;
    }
    if (t.isBreakStatement(stmt)) {
      lines.push(`${indent(level)}break;`);
      continue;
    }
    if (t.isFunctionDeclaration(stmt) && stmt.id) {
      const name = stmt.id.name;
      const params = stmt.params.map((param) => printPattern(param)).join(", ");
      const bodyLines = printStatementLines(stmt.body.body, level + 1);
      lines.push(`${indent(level)}function ${name}(${params}) {`);
      lines.push(...bodyLines);
      lines.push(`${indent(level)}}`);
    }
  }

  return lines;
}

function asStatementList(stmt) {
  if (t.isBlockStatement(stmt)) return stmt.body;
  return [stmt];
}

function printInlineIf(stmt) {
  const test = printExpression(stmt.test);
  const consequentLines = printStatementLines(asStatementList(stmt.consequent), 0);
  const consequentBody = consequentLines.length
    ? `if (${test}) {\n${consequentLines.join("\n")}\n}`
    : `if (${test}) {}`;

  if (!stmt.alternate) return consequentBody;

  if (t.isIfStatement(stmt.alternate)) {
    return `${consequentBody} else ${printInlineIf(stmt.alternate)}`;
  }

  const alternateLines = printStatementLines(asStatementList(stmt.alternate), 0);
  const alternateBody = alternateLines.length
    ? ` else {\n${alternateLines.join("\n")}\n}`
    : " else {}";
  return `${consequentBody}${alternateBody}`;
}

function printCallExpression(expr) {
  const callee = printExpression(expr.callee);
  const args = expr.arguments.map((arg) => printExpression(arg)).join(", ");
  return `${callee}(${args})`;
}

function printMemberExpression(expr) {
  const object = printExpression(expr.object);
  const prop = expr.computed ? `[${printExpression(expr.property)}]` : `.${expr.property.name}`;
  return `${object}${prop}`;
}

function printOptionalMemberExpression(expr) {
  const object = printExpression(expr.object);
  const prop = expr.computed ? `[${printExpression(expr.property)}]` : `.${expr.property.name}`;
  return `${object}?.${prop.startsWith(".") ? prop.slice(1) : prop}`;
}

function printOptionalCallExpression(expr) {
  const callee = printExpression(expr.callee);
  const args = expr.arguments.map((arg) => printExpression(arg)).join(", ");
  return `${callee}?.(${args})`;
}

function printTemplateLiteral(expr) {
  const parts = expr.quasis.map((q) => q.value.cooked || "");
  if (expr.expressions.length === 0) {
    return printLiteral(parts.join(""));
  }
  const expressions = expr.expressions.map((e) => printExpression(e));

  let output = "`";
  for (let i = 0; i < parts.length; i += 1) {
    output += escapeTemplateChunk(parts[i]);
    if (expressions[i]) output += "${" + expressions[i] + "}";
  }
  output += "`";

  return output;
}

function escapeTemplateChunk(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\$\{/g, "\\${");
}

function printArrayExpression(expr) {
  const parts = expr.elements.map((el) => {
    if (!el) return "";
    if (t.isSpreadElement(el)) return `...${printExpression(el.argument)}`;
    return printExpression(el);
  });
  return `[${parts.join(", ")}]`;
}

function printObjectExpression(expr) {
  const props = expr.properties.map((prop) => {
    if (t.isObjectProperty(prop)) {
      const key = t.isIdentifier(prop.key) ? prop.key.name : printExpression(prop.key);
      const value = printExpression(prop.value);
      if (prop.shorthand && t.isIdentifier(prop.value) && prop.value.name === key) {
        return key;
      }
      return `${key}: ${value}`;
    }
    if (t.isSpreadElement(prop)) {
      return `...${printExpression(prop.argument)}`;
    }
    return "";
  });
  return `{ ${props.filter(Boolean).join(", ")} }`;
}

function printLiteral(value, isTemplate = false) {
  const base = String(value)
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "")
    .replace(/\t/g, "\\t");
  if (isTemplate) {
    const escaped = base.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
    return `\`${escaped}\``;
  }
  const escaped = base.replace(/"/g, "\\\"");
  return `"${escaped}"`;
}

function normalizeText(text) {
  return text.replace(/\s+/g, " ").trim();
}

function indent(level) {
  return "  ".repeat(level);
}

function collectHookNames(fnNode) {
  const hooks = new Set();

  walkNode(fnNode, (node) => {
    if (t.isCallExpression(node) && t.isIdentifier(node.callee)) {
      if (HOOK_NAMES.has(node.callee.name)) {
        hooks.add(node.callee.name);
      }
    }
    if (t.isCallExpression(node) && t.isMemberExpression(node.callee)) {
      const prop = node.callee.property;
      if (t.isIdentifier(prop) && HOOK_NAMES.has(prop.name)) {
        hooks.add(prop.name);
      }
    }
  });

  return Array.from(hooks);
}

function walkNode(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    node.forEach((child) => walkNode(child, visit));
    return;
  }

  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    const value = node[key];
    if (value && typeof value === "object") {
      walkNode(value, visit);
    }
  }
}