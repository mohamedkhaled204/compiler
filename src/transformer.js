import traverseModule from "@babel/traverse";
import * as t from "@babel/types";

const traverse = traverseModule.default ?? traverseModule;

export function transform(ast) {
  const output = [];

  function addComponent(name, jsxNode, preStatements = []) {
    if (!name || !jsxNode) return;
    const bodyLines = buildComponentBody(jsxNode, preStatements);
    if (bodyLines.length === 0) return;
    output.push({ name, bodyLines });
  }

  traverse(ast, {
    FunctionDeclaration(path) {
      const name = path.node.id?.name;
      const result = findReturnedJSX(path.node);
      addComponent(name, result?.jsxNode, result?.preStatements);
    },
    VariableDeclarator(path) {
      if (!t.isIdentifier(path.node.id)) return;
      const name = path.node.id.name;
      const init = path.node.init;
      if (!t.isArrowFunctionExpression(init) && !t.isFunctionExpression(init)) {
        return;
      }
      const result = findReturnedJSX(init);
      addComponent(name, result?.jsxNode, result?.preStatements);
    },
  });

  return output;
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

  const tag = getTagName(node);
  lines.push(`${indent(level)}const ${varName} = document.createElement("${tag}");`);

  for (const attr of node.openingElement.attributes) {
    if (t.isJSXSpreadAttribute(attr)) continue;
    const attrName = normalizeAttributeName(attr.name.name);

    if (attrName.startsWith("on")) {
      const event = attrName.slice(2).toLowerCase();
      const handler = attr.value
        ? printExpression(getExpressionValue(attr.value))
        : "function(){}";
      lines.push(`${indent(level)}${varName}.addEventListener("${event}", ${handler});`);
      continue;
    }

    if (!attr.value) {
      lines.push(`${indent(level)}${varName}.setAttribute("${attrName}", "");`);
      continue;
    }

    if (t.isStringLiteral(attr.value)) {
      lines.push(
        `${indent(level)}${varName}.setAttribute("${attrName}", ${printLiteral(attr.value.value)});`
      );
      continue;
    }

    if (t.isJSXExpressionContainer(attr.value)) {
      const expr = attr.value.expression;
      lines.push(
        `${indent(level)}${varName}.setAttribute("${attrName}", ${printExpression(expr)});`
      );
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
        lines.push(
          `${indent(level)}${varName}.appendChild(document.createTextNode(${printLiteral(text)}));`
        );
      }
      index += 1;
      continue;
    }

    if (t.isJSXElement(child) || t.isJSXFragment(child)) {
      emitJSX(child, childVar, level, lines);
      lines.push(`${indent(level)}${varName}.appendChild(${childVar});`);
      index += 1;
      continue;
    }

    if (t.isJSXExpressionContainer(child)) {
      const expr = child.expression;
      lines.push(
        `${indent(level)}${varName}.appendChild(document.createTextNode(String(${printExpression(expr)})));`
      );
      index += 1;
    }
  }
}

function getTagName(node) {
  if (t.isJSXIdentifier(node.openingElement.name)) {
    return node.openingElement.name.name;
  }
  return "div";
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

function printExpression(expr) {
  if (!expr) return "undefined";
  if (t.isArrowFunctionExpression(expr) || t.isFunctionExpression(expr)) {
    return printFunctionExpression(expr);
  }
  if (t.isIdentifier(expr)) return expr.name;
  if (t.isStringLiteral(expr)) return printLiteral(expr.value);
  if (t.isNumericLiteral(expr)) return String(expr.value);
  if (t.isBooleanLiteral(expr)) return String(expr.value);
  if (t.isNullLiteral(expr)) return "null";
  if (t.isCallExpression(expr)) return printCallExpression(expr);
  if (t.isMemberExpression(expr)) return printMemberExpression(expr);
  if (t.isTemplateLiteral(expr)) return printTemplateLiteral(expr);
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
    const bodyLines = printStatements(expr.body.body);
    return `function (${params}) {${bodyLines}}`;
  }

  return `function (${params}) { return ${printExpression(expr.body)}; }`;
}

function printPattern(param) {
  if (t.isIdentifier(param)) return param.name;
  if (t.isAssignmentPattern(param)) {
    return `${printPattern(param.left)} = ${printExpression(param.right)}`;
  }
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
        const name = t.isIdentifier(decl.id) ? decl.id.name : "value";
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
        const name = t.isIdentifier(decl.id) ? decl.id.name : "value";
        const init = decl.init ? ` = ${printExpression(decl.init)}` : "";
        return `${name}${init}`;
      });
      lines.push(`${indent(level)}${stmt.kind} ${decls.join(", ")};`);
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

function printTemplateLiteral(expr) {
  const parts = expr.quasis.map((q) => q.value.cooked || "");
  const expressions = expr.expressions.map((e) => `\${${printExpression(e)}}`);

  let output = "";
  for (let i = 0; i < parts.length; i += 1) {
    output += parts[i];
    if (expressions[i]) output += expressions[i];
  }

  return printLiteral(output, true);
}

function printLiteral(value, isTemplate = false) {
  const escaped = String(value)
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "")
    .replace(/\t/g, "\\t")
    .replace(/"/g, "\\\"");
  return isTemplate ? `\`${escaped}\`` : `"${escaped}"`;
}

function normalizeText(text) {
  return text.replace(/\s+/g, " ").trim();
}

function indent(level) {
  return "  ".repeat(level);
}