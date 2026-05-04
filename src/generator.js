export function generateCode(components, fileName, options = {}) {
  const css = options.css ?? "";
  const styleId = options.styleId ?? null;

  let code = `// Generated from ${fileName}\n`;
  code += "// Vanilla JS output (no React, no imports)\n\n";

  if (css) {
    const cssLiteral = toTemplateLiteral(css);
    const styleIdLiteral = styleId ? `"${styleId}"` : "null";

    code += `injectStyles(${cssLiteral}, ${styleIdLiteral});\n\n`;
    code += "function injectStyles(cssText, styleId) {\n";
    code += "  if (!cssText) return;\n";
    code += "  if (styleId && document.getElementById(styleId)) return;\n";
    code += "  const style = document.createElement(\"style\");\n";
    code += "  if (styleId) style.id = styleId;\n";
    code += "  style.textContent = cssText;\n";
    code += "  document.head.appendChild(style);\n";
    code += "}\n\n";
  }

  components.forEach((comp) => {
    code += `// Component: ${comp.name}\n`;
    code += `function ${comp.name}() {\n`;
    code += `${comp.bodyLines.join("\n")}\n`;
    code += `}\n\n`;
  });

  return code;
}

function toTemplateLiteral(value) {
  const escaped = String(value)
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\$\{/g, "\\${");
  return `\`${escaped}\``;
}