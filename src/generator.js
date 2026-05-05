export function generateCode(components, fileName, options = {}) {
  const css = options.css ?? "";
  const styleId = options.styleId ?? null;
  const hooksUsed = Array.isArray(options.hooksUsed) ? options.hooksUsed : [];

  let code = `// Generated from ${fileName}\n`;
  code += "// Vanilla JS output (no React, no imports)\n\n";

  if (css) {
    const cssLiteral = toTemplateLiteral(css);
    const styleIdLiteral = styleId ? `"${styleId}"` : "null";

    code += "function injectStyles(cssText, styleId) {\n";
    code += "  if (!cssText) return;\n";
    code += "  if (styleId && document.getElementById(styleId)) return;\n";
    code += "  const style = document.createElement(\"style\");\n";
    code += "  if (styleId) style.id = styleId;\n";
    code += "  style.textContent = cssText;\n";
    code += "  document.head.appendChild(style);\n";
    code += "}\n\n";
    code += `injectStyles(${cssLiteral}, ${styleIdLiteral});\n\n`;
  }

  code += domRuntime();

  if (hooksUsed.length > 0) {
    code += hookRuntime(hooksUsed);
  }

  components.forEach((comp) => {
    const params = comp.params ? comp.params : "";
    code += `// Component: ${comp.name}\n`;
    code += `function ${comp.name}(${params}) {\n`;
    code += `${comp.bodyLines.join("\n")}\n`;
    code += `}\n\n`;
  });

  const rootComponent = resolveRootComponent(components, fileName);
  if (rootComponent) {
    if (hooksUsed.length > 0) {
      code += `__mount(${rootComponent.name}, document.body, __getRootProps());\n`;
    } else {
      code += `document.body.appendChild(${rootComponent.name}(__getRootProps()));\n`;
    }
  }

  return code;
}

function resolveRootComponent(components, fileName) {
  if (!components || components.length === 0) return null;

  const baseName = String(fileName).split(/[\\/]/).pop() || "";
  const stem = baseName.replace(/\.(tsx|jsx|ts|js)$/i, "");
  const match = components.find((comp) => comp.name === stem);
  return match ?? components[0];
}

function toTemplateLiteral(value) {
  const escaped = String(value)
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\$\{/g, "\\${");
  return `\`${escaped}\``;
}

function domRuntime() {
  let code = "";
  code += "function __appendChild(parent, child) {\n";
  code += "  if (child === null || child === undefined || child === false || child === true) return;\n";
  code += "  if (Array.isArray(child)) {\n";
  code += "    for (const item of child) __appendChild(parent, item);\n";
  code += "    return;\n";
  code += "  }\n";
  code += "  const isNode = child && (child.nodeType || (typeof Node !== \"undefined\" && child instanceof Node));\n";
  code += "  if (isNode) {\n";
  code += "    parent.appendChild(child);\n";
  code += "    return;\n";
  code += "  }\n";
  code += "  parent.appendChild(document.createTextNode(String(child)));\n";
  code += "}\n\n";

  code += "function __setAttribute(el, name, value) {\n";
  code += "  if (value === null || value === undefined || value === false) return;\n";
  code += "  el.setAttribute(name, String(value));\n";
  code += "}\n\n";

  code += "function __setStyle(el, value) {\n";
  code += "  if (!value) return;\n";
  code += "  if (typeof value === \"string\") {\n";
  code += "    el.setAttribute(\"style\", value);\n";
  code += "    return;\n";
  code += "  }\n";
  code += "  if (typeof value !== \"object\") return;\n";
  code += "  for (const key of Object.keys(value)) {\n";
  code += "    const styleValue = value[key];\n";
  code += "    if (styleValue === null || styleValue === undefined) continue;\n";
  code += "    if (key.includes(\"-\")) {\n";
  code += "      el.style.setProperty(key, String(styleValue));\n";
  code += "    } else {\n";
  code += "      el.style[key] = String(styleValue);\n";
  code += "    }\n";
  code += "  }\n";
  code += "}\n\n";

  code += "function __addEventListener(el, event, handler) {\n";
  code += "  if (typeof handler !== \"function\") return;\n";
  code += "  el.addEventListener(event, handler);\n";
  code += "}\n\n";

  code += "function __renderComponent(component, props) {\n";
  code += "  return component(props || {});\n";
  code += "}\n\n";

  code += "function __getRootProps() {\n";
  code += "  if (typeof window !== \"undefined\" && window.__COMPILER_PROPS__) {\n";
  code += "    return window.__COMPILER_PROPS__ || {};\n";
  code += "  }\n";
  code += "  return {};\n";
  code += "}\n\n";

  return code;
}

function hookRuntime(hooksUsed) {
  const hooks = new Set(hooksUsed);
  const needsDeps =
    hooks.has("useEffect") || hooks.has("useMemo") || hooks.has("useCallback");
  const needsEffects = hooks.has("useEffect");
  let code = "";

  code += "let __currentInstance = null;\n";
  code += "function __getCurrentInstance() {\n";
  code += "  if (!__currentInstance) {\n";
  code += "    throw new Error(\"Hooks can only be called inside a component render.\");\n";
  code += "  }\n";
  code += "  return __currentInstance;\n";
  code += "}\n\n";

  if (needsDeps) {
    code += "function __areHookDepsEqual(prevDeps, nextDeps) {\n";
    code += "  if (!Array.isArray(prevDeps) || !Array.isArray(nextDeps)) return false;\n";
    code += "  if (prevDeps.length !== nextDeps.length) return false;\n";
    code += "  for (let i = 0; i < prevDeps.length; i += 1) {\n";
    code += "    if (!Object.is(prevDeps[i], nextDeps[i])) return false;\n";
    code += "  }\n";
    code += "  return true;\n";
    code += "}\n\n";
  }

  if (needsEffects) {
    code += "function __flushEffects(instance) {\n";
    code += "  if (!instance.pendingEffects.length) return;\n";
    code += "  const effects = instance.pendingEffects.slice();\n";
    code += "  instance.pendingEffects.length = 0;\n";
    code += "  const run = () => {\n";
    code += "    for (const item of effects) {\n";
    code += "      const previous = instance.hooks[item.index];\n";
    code += "      if (previous && typeof previous.cleanup === \"function\") {\n";
    code += "        previous.cleanup();\n";
    code += "      }\n";
    code += "      const cleanup = item.effect();\n";
    code += "      instance.hooks[item.index] = {\n";
    code += "        deps: item.deps,\n";
    code += "        cleanup: typeof cleanup === \"function\" ? cleanup : null,\n";
    code += "      };\n";
    code += "    }\n";
    code += "  };\n";
    code += "  if (typeof queueMicrotask === \"function\") {\n";
    code += "    queueMicrotask(run);\n";
    code += "  } else {\n";
    code += "    setTimeout(run, 0);\n";
    code += "  }\n";
    code += "}\n\n";
  }

  code += "function __renderInstance(instance) {\n";
  code += "  instance.hookIndex = 0;\n";
  code += "  instance.pendingEffects = [];\n";
  code += "  instance.childIndex = 0;\n";
  code += "  __currentInstance = instance;\n";
  code += "  const nextRoot = instance.component(instance.props || {});\n";
  code += "  __currentInstance = null;\n";
  code += "  if (instance.root && instance.root.parentNode) {\n";
  code += "    instance.root.parentNode.replaceChild(nextRoot, instance.root);\n";
  code += "  } else {\n";
  code += "    instance.mountTarget.appendChild(nextRoot);\n";
  code += "  }\n";
  code += "  instance.root = nextRoot;\n";
  if (needsEffects) {
    code += "  __flushEffects(instance);\n";
  }
  code += "}\n\n";

  code += "function __mount(component, mountTarget, props) {\n";
  code += "  const instance = {\n";
  code += "    component,\n";
  code += "    props: props || {},\n";
  code += "    hooks: [],\n";
  code += "    hookIndex: 0,\n";
  code += "    pendingEffects: [],\n";
  code += "    children: [],\n";
  code += "    childIndex: 0,\n";
  code += "    root: null,\n";
  code += "    mountTarget: mountTarget || document.body,\n";
  code += "  };\n";
  code += "  __renderInstance(instance);\n";
  code += "  return instance;\n";
  code += "}\n\n";

  code += "function __renderComponent(component, props) {\n";
  code += "  const parent = __getCurrentInstance();\n";
  code += "  const index = parent.childIndex++;\n";
  code += "  let instance = parent.children[index];\n";
  code += "  if (!instance || instance.component !== component) {\n";
  code += "    instance = {\n";
  code += "      component,\n";
  code += "      props: {},\n";
  code += "      hooks: [],\n";
  code += "      hookIndex: 0,\n";
  code += "      pendingEffects: [],\n";
  code += "      children: [],\n";
  code += "      childIndex: 0,\n";
  code += "      root: null,\n";
  code += "      mountTarget: null,\n";
  code += "    };\n";
  code += "    parent.children[index] = instance;\n";
  code += "  }\n";
  code += "  instance.props = props || {};\n";
  code += "  instance.hookIndex = 0;\n";
  code += "  instance.pendingEffects = [];\n";
  code += "  instance.childIndex = 0;\n";
  code += "  const prev = __currentInstance;\n";
  code += "  __currentInstance = instance;\n";
  code += "  const nextRoot = component(instance.props);\n";
  code += "  __currentInstance = prev;\n";
  code += "  instance.root = nextRoot;\n";
  if (needsEffects) {
    code += "  __flushEffects(instance);\n";
  }
  code += "  return nextRoot;\n";
  code += "}\n\n";

  if (hooks.has("useState")) {
    code += "function useState(initialValue) {\n";
    code += "  const instance = __getCurrentInstance();\n";
    code += "  const index = instance.hookIndex++;\n";
    code += "  if (!Object.prototype.hasOwnProperty.call(instance.hooks, index)) {\n";
    code += "    instance.hooks[index] = typeof initialValue === \"function\" ? initialValue() : initialValue;\n";
    code += "  }\n";
    code += "  const setState = (value) => {\n";
    code += "    const nextValue = typeof value === \"function\" ? value(instance.hooks[index]) : value;\n";
    code += "    if (!Object.is(nextValue, instance.hooks[index])) {\n";
    code += "      instance.hooks[index] = nextValue;\n";
    code += "      __renderInstance(instance);\n";
    code += "    }\n";
    code += "  };\n";
    code += "  return [instance.hooks[index], setState];\n";
    code += "}\n\n";
  }

  if (hooks.has("useReducer")) {
    code += "function useReducer(reducer, initialArg, init) {\n";
    code += "  const instance = __getCurrentInstance();\n";
    code += "  const index = instance.hookIndex++;\n";
    code += "  if (!Object.prototype.hasOwnProperty.call(instance.hooks, index)) {\n";
    code += "    instance.hooks[index] = init ? init(initialArg) : initialArg;\n";
    code += "  }\n";
    code += "  const dispatch = (action) => {\n";
    code += "    const nextValue = reducer(instance.hooks[index], action);\n";
    code += "    if (!Object.is(nextValue, instance.hooks[index])) {\n";
    code += "      instance.hooks[index] = nextValue;\n";
    code += "      __renderInstance(instance);\n";
    code += "    }\n";
    code += "  };\n";
    code += "  return [instance.hooks[index], dispatch];\n";
    code += "}\n\n";
  }

  if (hooks.has("useRef")) {
    code += "function useRef(initialValue) {\n";
    code += "  const instance = __getCurrentInstance();\n";
    code += "  const index = instance.hookIndex++;\n";
    code += "  if (!Object.prototype.hasOwnProperty.call(instance.hooks, index)) {\n";
    code += "    instance.hooks[index] = { current: initialValue };\n";
    code += "  }\n";
    code += "  return instance.hooks[index];\n";
    code += "}\n\n";
  }

  if (hooks.has("useMemo")) {
    code += "function useMemo(factory, deps) {\n";
    code += "  const instance = __getCurrentInstance();\n";
    code += "  const index = instance.hookIndex++;\n";
    code += "  const prev = instance.hooks[index];\n";
    code += "  if (prev && deps && __areHookDepsEqual(prev.deps, deps)) {\n";
    code += "    return prev.value;\n";
    code += "  }\n";
    code += "  const value = factory();\n";
    code += "  instance.hooks[index] = { value, deps };\n";
    code += "  return value;\n";
    code += "}\n\n";
  }

  if (hooks.has("useCallback")) {
    code += "function useCallback(callback, deps) {\n";
    code += "  const instance = __getCurrentInstance();\n";
    code += "  const index = instance.hookIndex++;\n";
    code += "  const prev = instance.hooks[index];\n";
    code += "  if (prev && deps && __areHookDepsEqual(prev.deps, deps)) {\n";
    code += "    return prev.callback;\n";
    code += "  }\n";
    code += "  instance.hooks[index] = { callback, deps };\n";
    code += "  return callback;\n";
    code += "}\n\n";
  }

  if (hooks.has("useEffect")) {
    code += "function useEffect(effect, deps) {\n";
    code += "  const instance = __getCurrentInstance();\n";
    code += "  const index = instance.hookIndex++;\n";
    code += "  const prev = instance.hooks[index];\n";
    code += "  const hasChanged = !prev || !deps || !__areHookDepsEqual(prev.deps, deps);\n";
    code += "  if (hasChanged) {\n";
    code += "    instance.pendingEffects.push({ index, effect, deps });\n";
    code += "  }\n";
    code += "  if (!prev) {\n";
    code += "    instance.hooks[index] = { deps, cleanup: null };\n";
    code += "  }\n";
    code += "}\n\n";
  }

  if (hooks.has("useContext")) {
    code += "function useContext(context) {\n";
    code += "  if (!context) return undefined;\n";
    code += "  if (Object.prototype.hasOwnProperty.call(context, \"value\")) {\n";
    code += "    return context.value;\n";
    code += "  }\n";
    code += "  return context.current;\n";
    code += "}\n\n";
  }

  return code;
}