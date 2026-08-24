/* @ds-bundle: {"format":4,"namespace":"CleopatraDesignSystem_e9996c","components":[{"name":"Button","sourcePath":"components/actions/Button.jsx"},{"name":"IconButton","sourcePath":"components/actions/IconButton.jsx"},{"name":"Avatar","sourcePath":"components/data/Avatar.jsx"},{"name":"Chart","sourcePath":"components/data/Chart.jsx"},{"name":"Stat","sourcePath":"components/data/Stat.jsx"},{"name":"Table","sourcePath":"components/data/Table.jsx"},{"name":"Alert","sourcePath":"components/feedback/Alert.jsx"},{"name":"Badge","sourcePath":"components/feedback/Badge.jsx"},{"name":"EmptyState","sourcePath":"components/feedback/EmptyState.jsx"},{"name":"Progress","sourcePath":"components/feedback/Progress.jsx"},{"name":"Skeleton","sourcePath":"components/feedback/Skeleton.jsx"},{"name":"Spinner","sourcePath":"components/feedback/Spinner.jsx"},{"name":"Tag","sourcePath":"components/feedback/Tag.jsx"},{"name":"Toast","sourcePath":"components/feedback/Toast.jsx"},{"name":"Tooltip","sourcePath":"components/feedback/Tooltip.jsx"},{"name":"Checkbox","sourcePath":"components/forms/Checkbox.jsx"},{"name":"DateInput","sourcePath":"components/forms/DateInput.jsx"},{"name":"Field","sourcePath":"components/forms/Field.jsx"},{"name":"Input","sourcePath":"components/forms/Input.jsx"},{"name":"Radio","sourcePath":"components/forms/Radio.jsx"},{"name":"Select","sourcePath":"components/forms/Select.jsx"},{"name":"Slider","sourcePath":"components/forms/Slider.jsx"},{"name":"Switch","sourcePath":"components/forms/Switch.jsx"},{"name":"Textarea","sourcePath":"components/forms/Textarea.jsx"},{"name":"Breadcrumbs","sourcePath":"components/navigation/Breadcrumbs.jsx"},{"name":"Pagination","sourcePath":"components/navigation/Pagination.jsx"},{"name":"SideNav","sourcePath":"components/navigation/SideNav.jsx"},{"name":"Tabs","sourcePath":"components/navigation/Tabs.jsx"},{"name":"TopBar","sourcePath":"components/navigation/TopBar.jsx"},{"name":"Card","sourcePath":"components/surfaces/Card.jsx"},{"name":"Frame","sourcePath":"components/surfaces/Frame.jsx"},{"name":"Menu","sourcePath":"components/surfaces/Menu.jsx"},{"name":"Modal","sourcePath":"components/surfaces/Modal.jsx"}],"sourceHashes":{"components/actions/Button.jsx":"0ba4f4add95a","components/actions/IconButton.jsx":"8e5bd6acb21e","components/data/Avatar.jsx":"7660a5244f30","components/data/Chart.jsx":"951eaee68146","components/data/Stat.jsx":"1ddb4298b8cb","components/data/Table.jsx":"d4082ca9c621","components/feedback/Alert.jsx":"a97ee015851f","components/feedback/Badge.jsx":"4adbb9f5edf2","components/feedback/EmptyState.jsx":"2bf82884f91d","components/feedback/Progress.jsx":"48b54e42c4bf","components/feedback/Skeleton.jsx":"b5ee25c29d9e","components/feedback/Spinner.jsx":"659f38fce19c","components/feedback/Tag.jsx":"55a6bb45705b","components/feedback/Toast.jsx":"61aa38bdfde4","components/feedback/Tooltip.jsx":"d3229b0a73fb","components/forms/Checkbox.jsx":"a6ab8ffec059","components/forms/DateInput.jsx":"b77e2a0b7439","components/forms/Field.jsx":"f755b616049b","components/forms/Input.jsx":"19eef5eb252c","components/forms/Radio.jsx":"ab884040cc59","components/forms/Select.jsx":"6cddb51d2204","components/forms/Slider.jsx":"abd35fcf17fd","components/forms/Switch.jsx":"db530430afe2","components/forms/Textarea.jsx":"0a6b12b5013c","components/navigation/Breadcrumbs.jsx":"d26162d2f89c","components/navigation/Pagination.jsx":"69a810134a9c","components/navigation/SideNav.jsx":"9c2c040d467f","components/navigation/Tabs.jsx":"e55192dd36e8","components/navigation/TopBar.jsx":"53448220bead","components/surfaces/Card.jsx":"ffe9a8049587","components/surfaces/Frame.jsx":"13564ee31b5d","components/surfaces/Menu.jsx":"8b5fd6cca596","components/surfaces/Modal.jsx":"76552b885132","ui_kits/app/AppShell.jsx":"3fbac1cec4d5","ui_kits/app/DashboardScreen.jsx":"4b07bade24cb","ui_kits/app/LoginScreen.jsx":"fda0110a375c","ui_kits/app/SettingsScreen.jsx":"e0c09ba226ed","ui_kits/app/icons.jsx":"4cf105d8131f"},"inlinedExternals":[],"unexposedExports":[{"name":"alertIcons","sourcePath":"components/feedback/Alert.jsx"}]} */

(() => {

const __ds_ns = (window.CleopatraDesignSystem_e9996c = window.CleopatraDesignSystem_e9996c || {});

const __ds_scope = {};

(__ds_ns.__errors = __ds_ns.__errors || []);

// components/actions/Button.jsx
try { (() => {
function _extends() { return _extends = Object.assign ? Object.assign.bind() : function (n) { for (var e = 1; e < arguments.length; e++) { var t = arguments[e]; for (var r in t) ({}).hasOwnProperty.call(t, r) && (n[r] = t[r]); } return n; }, _extends.apply(null, arguments); }
function Button({
  variant = "primary",
  size = "md",
  loading = false,
  disabled = false,
  fullWidth = false,
  iconLeft,
  iconRight,
  type = "button",
  className = "",
  children,
  ...rest
}) {
  return /*#__PURE__*/React.createElement("button", _extends({
    type: type,
    disabled: disabled || loading,
    className: ["clp-btn", "clp-btn--" + variant, "clp-btn--" + size, fullWidth ? "clp-btn--full" : "", className].join(" ").trim()
  }, rest), loading ? /*#__PURE__*/React.createElement("span", {
    className: "clp-btn__spin"
  }) : iconLeft || null, /*#__PURE__*/React.createElement("span", null, children), iconRight || null);
}
Object.assign(__ds_scope, { Button });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/actions/Button.jsx", error: String((e && e.message) || e) }); }

// components/actions/IconButton.jsx
try { (() => {
function _extends() { return _extends = Object.assign ? Object.assign.bind() : function (n) { for (var e = 1; e < arguments.length; e++) { var t = arguments[e]; for (var r in t) ({}).hasOwnProperty.call(t, r) && (n[r] = t[r]); } return n; }, _extends.apply(null, arguments); }
function IconButton({
  icon,
  label,
  variant = "ghost",
  size = "md",
  disabled = false,
  className = "",
  ...rest
}) {
  return /*#__PURE__*/React.createElement("button", _extends({
    type: "button",
    "aria-label": label,
    title: label,
    disabled: disabled,
    className: ["clp-iconbtn", "clp-iconbtn--" + variant, "clp-iconbtn--" + size, className].join(" ").trim()
  }, rest), icon);
}
Object.assign(__ds_scope, { IconButton });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/actions/IconButton.jsx", error: String((e && e.message) || e) }); }

// components/data/Avatar.jsx
try { (() => {
function Avatar({
  name = "",
  src,
  size = 32,
  status,
  className = ""
}) {
  const initials = name.split(/\s+/).map(w => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
  const cls = [24, 32, 40, 56].includes(size) ? "clp-avatar--" + size : "clp-avatar--32";
  return /*#__PURE__*/React.createElement("span", {
    className: ["clp-avatar", cls, className].join(" ").trim(),
    title: name
  }, src ? /*#__PURE__*/React.createElement("img", {
    src: src,
    alt: name
  }) : initials || "?", status ? /*#__PURE__*/React.createElement("span", {
    className: ["clp-avatar__dot", status === "offline" ? "clp-avatar__dot--off" : ""].join(" ").trim()
  }) : null);
}
Object.assign(__ds_scope, { Avatar });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/data/Avatar.jsx", error: String((e && e.message) || e) }); }

// components/data/Chart.jsx
try { (() => {
function Chart({
  type = "bar",
  data = [],
  height = 180,
  showValues = false,
  formatValue
}) {
  const W = 600,
    H = height,
    padB = 22,
    padT = 8;
  const max = Math.max(...data.map(d => d.value), 1);
  const innerH = H - padB - padT;
  const fmt = formatValue || (v => v);
  const grid = [0.25, 0.5, 0.75, 1];
  const gap = 8,
    bw = (W - gap * (data.length - 1)) / data.length;
  const pts = data.map((d, i) => [data.length > 1 ? i / (data.length - 1) * W : W / 2, padT + innerH * (1 - d.value / max)]);
  return /*#__PURE__*/React.createElement("div", {
    className: "clp-chart",
    style: {
      width: "100%"
    }
  }, /*#__PURE__*/React.createElement("svg", {
    viewBox: `0 0 ${W} ${H}`,
    width: "100%",
    height: H,
    preserveAspectRatio: "none",
    style: {
      display: "block"
    }
  }, grid.map(g => /*#__PURE__*/React.createElement("line", {
    key: g,
    x1: "0",
    x2: W,
    y1: padT + innerH * (1 - g),
    y2: padT + innerH * (1 - g),
    stroke: "var(--border-1)",
    strokeWidth: "1"
  })), /*#__PURE__*/React.createElement("line", {
    x1: "0",
    x2: W,
    y1: padT + innerH,
    y2: padT + innerH,
    stroke: "var(--border-2)",
    strokeWidth: "1"
  }), type === "bar" ? data.map((d, i) => {
    const h = innerH * (d.value / max);
    return /*#__PURE__*/React.createElement("rect", {
      key: i,
      x: i * (bw + gap),
      y: padT + innerH - h,
      width: bw,
      height: h,
      fill: d.accent ? "var(--gold-400)" : "color-mix(in srgb,var(--gold-500) 55%,transparent)"
    });
  }) : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("polygon", {
    points: `0,${padT + innerH} ${pts.map(p => p.join(",")).join(" ")} ${W},${padT + innerH}`,
    fill: "color-mix(in srgb,var(--gold-500) 12%,transparent)"
  }), /*#__PURE__*/React.createElement("polyline", {
    points: pts.map(p => p.join(",")).join(" "),
    fill: "none",
    stroke: "var(--gold-400)",
    strokeWidth: "2",
    vectorEffect: "non-scaling-stroke"
  }))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: `repeat(${data.length},1fr)`,
      marginTop: 6
    }
  }, data.map((d, i) => /*#__PURE__*/React.createElement("span", {
    key: i,
    style: {
      fontSize: 11,
      color: "var(--text-3)",
      textAlign: type === "bar" ? "center" : i === 0 ? "left" : i === data.length - 1 ? "right" : "center",
      fontFamily: "var(--font-data)"
    }
  }, d.label, showValues ? /*#__PURE__*/React.createElement("span", {
    style: {
      display: "block",
      color: "var(--text-2)"
    }
  }, fmt(d.value)) : null))));
}
Object.assign(__ds_scope, { Chart });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/data/Chart.jsx", error: String((e && e.message) || e) }); }

// components/data/Stat.jsx
try { (() => {
const arrows = {
  up: /*#__PURE__*/React.createElement("svg", {
    width: "11",
    height: "11",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "2.5",
    strokeLinecap: "round",
    strokeLinejoin: "round"
  }, /*#__PURE__*/React.createElement("path", {
    d: "M12 19V5m-6 6 6-6 6 6"
  })),
  down: /*#__PURE__*/React.createElement("svg", {
    width: "11",
    height: "11",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "2.5",
    strokeLinecap: "round",
    strokeLinejoin: "round"
  }, /*#__PURE__*/React.createElement("path", {
    d: "M12 5v14m6-6-6 6-6-6"
  })),
  flat: /*#__PURE__*/React.createElement("svg", {
    width: "11",
    height: "11",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "2.5",
    strokeLinecap: "round"
  }, /*#__PURE__*/React.createElement("path", {
    d: "M4 12h16"
  }))
};
function Stat({
  label,
  value,
  delta,
  trend = "flat",
  hint
}) {
  return /*#__PURE__*/React.createElement("div", {
    className: "clp-stat"
  }, /*#__PURE__*/React.createElement("span", {
    className: "clp-caps"
  }, label), /*#__PURE__*/React.createElement("span", {
    className: "clp-stat__value"
  }, value), delta || hint ? /*#__PURE__*/React.createElement("span", {
    style: {
      display: "flex",
      gap: 8,
      alignItems: "baseline"
    }
  }, delta ? /*#__PURE__*/React.createElement("span", {
    className: "clp-stat__delta clp-stat__delta--" + trend
  }, arrows[trend], delta) : null, hint ? /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: "var(--text-3)"
    }
  }, hint) : null) : null);
}
Object.assign(__ds_scope, { Stat });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/data/Stat.jsx", error: String((e && e.message) || e) }); }

// components/feedback/Alert.jsx
try { (() => {
const icons = {
  info: /*#__PURE__*/React.createElement("svg", {
    width: "16",
    height: "16",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.75",
    strokeLinecap: "round"
  }, /*#__PURE__*/React.createElement("circle", {
    cx: "12",
    cy: "12",
    r: "9"
  }), /*#__PURE__*/React.createElement("path", {
    d: "M12 8h.01M12 11.5V16"
  })),
  ok: /*#__PURE__*/React.createElement("svg", {
    width: "16",
    height: "16",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.75",
    strokeLinecap: "round",
    strokeLinejoin: "round"
  }, /*#__PURE__*/React.createElement("circle", {
    cx: "12",
    cy: "12",
    r: "9"
  }), /*#__PURE__*/React.createElement("path", {
    d: "m8.5 12.5 2.5 2.5 5-5.5"
  })),
  warn: /*#__PURE__*/React.createElement("svg", {
    width: "16",
    height: "16",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.75",
    strokeLinecap: "round",
    strokeLinejoin: "round"
  }, /*#__PURE__*/React.createElement("path", {
    d: "M12 3.5 22 20H2Z"
  }), /*#__PURE__*/React.createElement("path", {
    d: "M12 10v4M12 17h.01"
  })),
  danger: /*#__PURE__*/React.createElement("svg", {
    width: "16",
    height: "16",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.75",
    strokeLinecap: "round"
  }, /*#__PURE__*/React.createElement("circle", {
    cx: "12",
    cy: "12",
    r: "9"
  }), /*#__PURE__*/React.createElement("path", {
    d: "m9 9 6 6M15 9l-6 6"
  }))
};
function Alert({
  tone = "info",
  title,
  onDismiss,
  children
}) {
  return /*#__PURE__*/React.createElement("div", {
    className: "clp-alert clp-alert--" + tone,
    role: "alert"
  }, /*#__PURE__*/React.createElement("span", {
    className: "clp-alert__icon"
  }, icons[tone] || icons.info), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1
    }
  }, title ? /*#__PURE__*/React.createElement("div", {
    className: "clp-alert__title"
  }, title) : null, children ? /*#__PURE__*/React.createElement("div", {
    className: "clp-alert__body"
  }, children) : null), onDismiss ? /*#__PURE__*/React.createElement("button", {
    type: "button",
    "aria-label": "Dismiss",
    onClick: onDismiss,
    className: "clp-iconbtn clp-iconbtn--ghost clp-iconbtn--sm",
    style: {
      margin: "-4px -6px 0 0"
    }
  }, /*#__PURE__*/React.createElement("svg", {
    width: "14",
    height: "14",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "2",
    strokeLinecap: "round"
  }, /*#__PURE__*/React.createElement("path", {
    d: "m6 6 12 12M18 6 6 18"
  }))) : null);
}
const alertIcons = icons;
Object.assign(__ds_scope, { Alert, alertIcons });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/feedback/Alert.jsx", error: String((e && e.message) || e) }); }

// components/feedback/Badge.jsx
try { (() => {
function Badge({
  tone = "neutral",
  variant = "soft",
  dot = false,
  className = "",
  children
}) {
  return /*#__PURE__*/React.createElement("span", {
    className: ["clp-badge", "clp-badge--" + tone, "clp-badge--" + variant, className].join(" ").trim()
  }, dot ? /*#__PURE__*/React.createElement("span", {
    className: "clp-badge__dot"
  }) : null, children);
}
Object.assign(__ds_scope, { Badge });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/feedback/Badge.jsx", error: String((e && e.message) || e) }); }

// components/feedback/EmptyState.jsx
try { (() => {
function EmptyState({
  icon,
  title,
  description,
  action
}) {
  return /*#__PURE__*/React.createElement("div", {
    className: "clp-empty"
  }, /*#__PURE__*/React.createElement("div", {
    className: "clp-empty__icon"
  }, icon || /*#__PURE__*/React.createElement("svg", {
    width: "18",
    height: "18",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.5",
    strokeLinecap: "round"
  }, /*#__PURE__*/React.createElement("circle", {
    cx: "12",
    cy: "10",
    r: "5"
  }), /*#__PURE__*/React.createElement("circle", {
    cx: "12",
    cy: "10",
    r: "1.6",
    fill: "currentColor",
    stroke: "none"
  }), /*#__PURE__*/React.createElement("path", {
    d: "M4 18.5 Q12 22.5 20 18.5"
  }))), /*#__PURE__*/React.createElement("div", {
    className: "clp-empty__title"
  }, title), description ? /*#__PURE__*/React.createElement("div", {
    className: "clp-empty__desc"
  }, description) : null, action ? /*#__PURE__*/React.createElement("div", {
    className: "clp-empty__action"
  }, action) : null);
}
Object.assign(__ds_scope, { EmptyState });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/feedback/EmptyState.jsx", error: String((e && e.message) || e) }); }

// components/feedback/Progress.jsx
try { (() => {
function Progress({
  value = 0,
  max = 100,
  size = "md",
  indeterminate = false,
  label,
  showValue = false
}) {
  const pct = Math.max(0, Math.min(100, value / max * 100));
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      gap: 6,
      width: "100%"
    }
  }, label || showValue ? /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "baseline"
    }
  }, label ? /*#__PURE__*/React.createElement("span", {
    className: "clp-caps"
  }, label) : /*#__PURE__*/React.createElement("span", null), showValue && !indeterminate ? /*#__PURE__*/React.createElement("span", {
    className: "clp-num",
    style: {
      fontSize: 12,
      color: "var(--text-2)"
    }
  }, Math.round(pct), "%") : null) : null, /*#__PURE__*/React.createElement("div", {
    className: ["clp-progress", size !== "md" ? "clp-progress--" + size : "", indeterminate ? "clp-progress--ind" : ""].join(" ").trim(),
    role: "progressbar",
    "aria-valuenow": indeterminate ? undefined : value,
    "aria-valuemax": max
  }, /*#__PURE__*/React.createElement("div", {
    className: "clp-progress__fill",
    style: indeterminate ? undefined : {
      width: pct + "%"
    }
  })));
}
Object.assign(__ds_scope, { Progress });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/feedback/Progress.jsx", error: String((e && e.message) || e) }); }

// components/feedback/Skeleton.jsx
try { (() => {
function Skeleton({
  width = "100%",
  height = 14,
  circle = false,
  style
}) {
  return /*#__PURE__*/React.createElement("span", {
    className: "clp-skeleton",
    style: {
      display: "block",
      width,
      height,
      borderRadius: circle ? "50%" : undefined,
      ...style
    }
  });
}
Object.assign(__ds_scope, { Skeleton });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/feedback/Skeleton.jsx", error: String((e && e.message) || e) }); }

// components/feedback/Spinner.jsx
try { (() => {
function Spinner({
  size = 24,
  label
}) {
  return /*#__PURE__*/React.createElement("span", {
    style: {
      display: "inline-flex",
      alignItems: "center",
      gap: 10
    },
    role: "status",
    "aria-label": label || "Loading"
  }, /*#__PURE__*/React.createElement("span", {
    className: "clp-spinner",
    style: {
      width: size,
      height: size,
      borderWidth: size >= 32 ? 3 : 2
    }
  }), label ? /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 13,
      color: "var(--text-2)"
    }
  }, label) : null);
}
Object.assign(__ds_scope, { Spinner });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/feedback/Spinner.jsx", error: String((e && e.message) || e) }); }

// components/feedback/Tag.jsx
try { (() => {
function Tag({
  icon,
  onRemove,
  children
}) {
  return /*#__PURE__*/React.createElement("span", {
    className: "clp-tag"
  }, icon || null, /*#__PURE__*/React.createElement("span", null, children), onRemove ? /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "clp-tag__x",
    "aria-label": "Remove",
    onClick: onRemove
  }, /*#__PURE__*/React.createElement("svg", {
    width: "12",
    height: "12",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "2",
    strokeLinecap: "round"
  }, /*#__PURE__*/React.createElement("path", {
    d: "m6 6 12 12M18 6 6 18"
  }))) : null);
}
Object.assign(__ds_scope, { Tag });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/feedback/Tag.jsx", error: String((e && e.message) || e) }); }

// components/feedback/Toast.jsx
try { (() => {
function Toast({
  tone = "info",
  title,
  description,
  action,
  onDismiss
}) {
  return /*#__PURE__*/React.createElement("div", {
    className: "clp-toast clp-toast--" + tone,
    role: "status"
  }, /*#__PURE__*/React.createElement("span", {
    className: "clp-toast__icon"
  }, __ds_scope.alertIcons[tone] || __ds_scope.alertIcons.info), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: "var(--fw-semi)",
      fontSize: 14,
      color: "var(--text-1)"
    }
  }, title), description ? /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      color: "var(--text-2)",
      marginTop: 2,
      lineHeight: 1.5
    }
  }, description) : null, action ? /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10
    }
  }, action) : null), onDismiss ? /*#__PURE__*/React.createElement("button", {
    type: "button",
    "aria-label": "Dismiss",
    onClick: onDismiss,
    className: "clp-iconbtn clp-iconbtn--ghost clp-iconbtn--sm",
    style: {
      margin: "-4px -6px 0 0"
    }
  }, /*#__PURE__*/React.createElement("svg", {
    width: "14",
    height: "14",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "2",
    strokeLinecap: "round"
  }, /*#__PURE__*/React.createElement("path", {
    d: "m6 6 12 12M18 6 6 18"
  }))) : null);
}
Object.assign(__ds_scope, { Toast });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/feedback/Toast.jsx", error: String((e && e.message) || e) }); }

// components/feedback/Tooltip.jsx
try { (() => {
function Tooltip({
  content,
  side = "top",
  children
}) {
  return /*#__PURE__*/React.createElement("span", {
    className: ["clp-tip", side === "bottom" ? "clp-tip--bottom" : ""].join(" ").trim(),
    tabIndex: 0
  }, children, /*#__PURE__*/React.createElement("span", {
    className: "clp-tip__bubble",
    role: "tooltip"
  }, content));
}
Object.assign(__ds_scope, { Tooltip });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/feedback/Tooltip.jsx", error: String((e && e.message) || e) }); }

// components/forms/Checkbox.jsx
try { (() => {
function _extends() { return _extends = Object.assign ? Object.assign.bind() : function (n) { for (var e = 1; e < arguments.length; e++) { var t = arguments[e]; for (var r in t) ({}).hasOwnProperty.call(t, r) && (n[r] = t[r]); } return n; }, _extends.apply(null, arguments); }
function Checkbox({
  label,
  checked,
  defaultChecked,
  onChange,
  disabled = false,
  indeterminate = false,
  ...rest
}) {
  return /*#__PURE__*/React.createElement("label", {
    className: ["clp-check", disabled ? "is-disabled" : ""].join(" ").trim()
  }, /*#__PURE__*/React.createElement("input", _extends({
    type: "checkbox",
    checked: checked,
    defaultChecked: defaultChecked,
    onChange: onChange,
    disabled: disabled
  }, rest)), /*#__PURE__*/React.createElement("span", {
    className: ["clp-check__box", indeterminate ? "is-ind" : ""].join(" ").trim()
  }, indeterminate ? /*#__PURE__*/React.createElement("svg", {
    width: "12",
    height: "12",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "3",
    strokeLinecap: "round"
  }, /*#__PURE__*/React.createElement("path", {
    d: "M5 12h14"
  })) : /*#__PURE__*/React.createElement("svg", {
    width: "12",
    height: "12",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "3",
    strokeLinecap: "round",
    strokeLinejoin: "round"
  }, /*#__PURE__*/React.createElement("path", {
    d: "m5 12.5 5 5 9-11"
  }))), label ? /*#__PURE__*/React.createElement("span", null, label) : null);
}
Object.assign(__ds_scope, { Checkbox });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/forms/Checkbox.jsx", error: String((e && e.message) || e) }); }

// components/data/Table.jsx
try { (() => {
function Table({
  columns = [],
  rows = [],
  rowKey = "id",
  selectable = false,
  loading = false,
  empty = null,
  onRowClick
}) {
  const [sel, setSel] = React.useState(() => new Set());
  const toggle = k => setSel(s => {
    const n = new Set(s);
    n.has(k) ? n.delete(k) : n.add(k);
    return n;
  });
  const allSel = rows.length > 0 && rows.every(r => sel.has(r[rowKey]));
  const cellCls = c => c.align === "num" ? "is-num" : c.align === "right" ? "is-right" : "";
  return /*#__PURE__*/React.createElement("table", {
    className: "clp-table"
  }, /*#__PURE__*/React.createElement("thead", null, /*#__PURE__*/React.createElement("tr", null, selectable ? /*#__PURE__*/React.createElement("th", {
    style: {
      width: 36,
      padding: "0 0 10px 14px"
    }
  }, /*#__PURE__*/React.createElement(__ds_scope.Checkbox, {
    checked: allSel,
    onChange: () => setSel(allSel ? new Set() : new Set(rows.map(r => r[rowKey])))
  })) : null, columns.map(c => /*#__PURE__*/React.createElement("th", {
    key: c.key,
    className: cellCls(c),
    style: c.width ? {
      width: c.width
    } : null
  }, c.label)))), /*#__PURE__*/React.createElement("tbody", null, loading ? [0, 1, 2].map(i => /*#__PURE__*/React.createElement("tr", {
    key: "s" + i
  }, selectable ? /*#__PURE__*/React.createElement("td", {
    style: {
      padding: "13px 0 13px 14px"
    }
  }, /*#__PURE__*/React.createElement(__ds_scope.Skeleton, {
    width: 18,
    height: 18
  })) : null, columns.map(c => /*#__PURE__*/React.createElement("td", {
    key: c.key
  }, /*#__PURE__*/React.createElement(__ds_scope.Skeleton, {
    width: c.align === "num" ? 48 : "70%",
    height: 12,
    style: c.align === "num" ? {
      marginLeft: "auto"
    } : null
  }))))) : rows.length === 0 ? /*#__PURE__*/React.createElement("tr", null, /*#__PURE__*/React.createElement("td", {
    colSpan: columns.length + (selectable ? 1 : 0),
    style: {
      padding: 0,
      borderBottom: 0
    }
  }, empty)) : rows.map(r => {
    const k = r[rowKey];
    return /*#__PURE__*/React.createElement("tr", {
      key: k,
      className: sel.has(k) ? "is-selected" : "",
      onClick: onRowClick ? () => onRowClick(r) : undefined,
      style: onRowClick ? {
        cursor: "pointer"
      } : null
    }, selectable ? /*#__PURE__*/React.createElement("td", {
      style: {
        padding: "13px 0 13px 14px"
      },
      onClick: e => e.stopPropagation()
    }, /*#__PURE__*/React.createElement(__ds_scope.Checkbox, {
      checked: sel.has(k),
      onChange: () => toggle(k)
    })) : null, columns.map(c => /*#__PURE__*/React.createElement("td", {
      key: c.key,
      className: cellCls(c)
    }, typeof c.render === "function" ? c.render(r) : r[c.key])));
  })));
}
Object.assign(__ds_scope, { Table });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/data/Table.jsx", error: String((e && e.message) || e) }); }

// components/forms/DateInput.jsx
try { (() => {
function _extends() { return _extends = Object.assign ? Object.assign.bind() : function (n) { for (var e = 1; e < arguments.length; e++) { var t = arguments[e]; for (var r in t) ({}).hasOwnProperty.call(t, r) && (n[r] = t[r]); } return n; }, _extends.apply(null, arguments); }
function DateInput({
  size = "md",
  invalid = false,
  className = "",
  ...rest
}) {
  return /*#__PURE__*/React.createElement("input", _extends({
    type: "date",
    className: ["clp-input", size !== "md" ? "clp-input--" + size : "", invalid ? "clp-input--invalid" : "", className].join(" ").trim(),
    style: {
      width: "auto",
      minWidth: 160
    }
  }, rest));
}
Object.assign(__ds_scope, { DateInput });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/forms/DateInput.jsx", error: String((e && e.message) || e) }); }

// components/forms/Field.jsx
try { (() => {
function Field({
  label,
  hint,
  error,
  required = false,
  htmlFor,
  children
}) {
  return /*#__PURE__*/React.createElement("div", {
    className: "clp-field"
  }, label ? /*#__PURE__*/React.createElement("label", {
    className: "clp-field__label",
    htmlFor: htmlFor
  }, label, required ? /*#__PURE__*/React.createElement("span", {
    className: "clp-field__req"
  }, "*") : null) : null, children, error ? /*#__PURE__*/React.createElement("div", {
    className: "clp-field__error"
  }, error) : hint ? /*#__PURE__*/React.createElement("div", {
    className: "clp-field__hint"
  }, hint) : null);
}
Object.assign(__ds_scope, { Field });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/forms/Field.jsx", error: String((e && e.message) || e) }); }

// components/forms/Input.jsx
try { (() => {
function _extends() { return _extends = Object.assign ? Object.assign.bind() : function (n) { for (var e = 1; e < arguments.length; e++) { var t = arguments[e]; for (var r in t) ({}).hasOwnProperty.call(t, r) && (n[r] = t[r]); } return n; }, _extends.apply(null, arguments); }
function Input({
  size = "md",
  invalid = false,
  leading,
  trailing,
  className = "",
  ...rest
}) {
  const cls = ["clp-input", size !== "md" ? "clp-input--" + size : "", invalid ? "clp-input--invalid" : "", className].join(" ").trim();
  if (!leading && !trailing) return /*#__PURE__*/React.createElement("input", _extends({
    className: cls
  }, rest));
  return /*#__PURE__*/React.createElement("div", {
    className: ["clp-inputwrap", leading ? "clp-inputwrap--lead" : "", trailing ? "clp-inputwrap--trail" : ""].join(" ").trim()
  }, leading ? /*#__PURE__*/React.createElement("span", {
    className: "clp-inputwrap__lead"
  }, leading) : null, /*#__PURE__*/React.createElement("input", _extends({
    className: cls
  }, rest)), trailing ? /*#__PURE__*/React.createElement("span", {
    className: "clp-inputwrap__trail"
  }, trailing) : null);
}
Object.assign(__ds_scope, { Input });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/forms/Input.jsx", error: String((e && e.message) || e) }); }

// components/forms/Radio.jsx
try { (() => {
function _extends() { return _extends = Object.assign ? Object.assign.bind() : function (n) { for (var e = 1; e < arguments.length; e++) { var t = arguments[e]; for (var r in t) ({}).hasOwnProperty.call(t, r) && (n[r] = t[r]); } return n; }, _extends.apply(null, arguments); }
function Radio({
  label,
  name,
  value,
  checked,
  defaultChecked,
  onChange,
  disabled = false,
  ...rest
}) {
  return /*#__PURE__*/React.createElement("label", {
    className: ["clp-radio", disabled ? "is-disabled" : ""].join(" ").trim()
  }, /*#__PURE__*/React.createElement("input", _extends({
    type: "radio",
    name: name,
    value: value,
    checked: checked,
    defaultChecked: defaultChecked,
    onChange: onChange,
    disabled: disabled
  }, rest)), /*#__PURE__*/React.createElement("span", {
    className: "clp-radio__ctrl"
  }), label ? /*#__PURE__*/React.createElement("span", null, label) : null);
}
Object.assign(__ds_scope, { Radio });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/forms/Radio.jsx", error: String((e && e.message) || e) }); }

// components/forms/Select.jsx
try { (() => {
function _extends() { return _extends = Object.assign ? Object.assign.bind() : function (n) { for (var e = 1; e < arguments.length; e++) { var t = arguments[e]; for (var r in t) ({}).hasOwnProperty.call(t, r) && (n[r] = t[r]); } return n; }, _extends.apply(null, arguments); }
function Select({
  options = [],
  placeholder,
  size = "md",
  invalid = false,
  className = "",
  value,
  defaultValue,
  ...rest
}) {
  const cls = ["clp-input", size !== "md" ? "clp-input--" + size : "", invalid ? "clp-input--invalid" : "", className].join(" ").trim();
  const dv = value === undefined && defaultValue === undefined && placeholder ? "" : defaultValue;
  return /*#__PURE__*/React.createElement("div", {
    className: "clp-inputwrap clp-inputwrap--trail",
    style: {
      display: "inline-flex"
    }
  }, /*#__PURE__*/React.createElement("select", _extends({
    className: cls,
    value: value,
    defaultValue: dv
  }, rest), placeholder ? /*#__PURE__*/React.createElement("option", {
    value: "",
    disabled: true
  }, placeholder) : null, options.map(o => /*#__PURE__*/React.createElement("option", {
    key: o.value,
    value: o.value,
    disabled: o.disabled
  }, o.label))), /*#__PURE__*/React.createElement("span", {
    className: "clp-inputwrap__trail",
    style: {
      pointerEvents: "none"
    }
  }, /*#__PURE__*/React.createElement("svg", {
    width: "14",
    height: "14",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "2",
    strokeLinecap: "round"
  }, /*#__PURE__*/React.createElement("path", {
    d: "m6 9 6 6 6-6"
  }))));
}
Object.assign(__ds_scope, { Select });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/forms/Select.jsx", error: String((e && e.message) || e) }); }

// components/forms/Slider.jsx
try { (() => {
function _extends() { return _extends = Object.assign ? Object.assign.bind() : function (n) { for (var e = 1; e < arguments.length; e++) { var t = arguments[e]; for (var r in t) ({}).hasOwnProperty.call(t, r) && (n[r] = t[r]); } return n; }, _extends.apply(null, arguments); }
function Slider({
  min = 0,
  max = 100,
  step = 1,
  value,
  defaultValue,
  onChange,
  showValue = false,
  disabled = false,
  unit = "",
  ...rest
}) {
  const [internal, setInternal] = React.useState(defaultValue !== undefined ? defaultValue : (min + max) / 2);
  const v = value !== undefined ? value : internal;
  const pct = (v - min) / (max - min) * 100;
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 12,
      width: "100%"
    }
  }, /*#__PURE__*/React.createElement("input", _extends({
    type: "range",
    className: "clp-slider",
    style: {
      "--val": pct + "%"
    },
    min: min,
    max: max,
    step: step,
    value: v,
    disabled: disabled,
    onChange: e => {
      const n = Number(e.target.value);
      if (value === undefined) setInternal(n);
      onChange && onChange(n);
    }
  }, rest)), showValue ? /*#__PURE__*/React.createElement("span", {
    className: "clp-num",
    style: {
      fontSize: 13,
      color: "var(--text-2)",
      minWidth: 38,
      textAlign: "right"
    }
  }, v, unit) : null);
}
Object.assign(__ds_scope, { Slider });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/forms/Slider.jsx", error: String((e && e.message) || e) }); }

// components/forms/Switch.jsx
try { (() => {
function _extends() { return _extends = Object.assign ? Object.assign.bind() : function (n) { for (var e = 1; e < arguments.length; e++) { var t = arguments[e]; for (var r in t) ({}).hasOwnProperty.call(t, r) && (n[r] = t[r]); } return n; }, _extends.apply(null, arguments); }
function Switch({
  label,
  checked,
  defaultChecked,
  onChange,
  disabled = false,
  ...rest
}) {
  return /*#__PURE__*/React.createElement("label", {
    className: ["clp-switch", disabled ? "is-disabled" : ""].join(" ").trim()
  }, /*#__PURE__*/React.createElement("input", _extends({
    type: "checkbox",
    role: "switch",
    checked: checked,
    defaultChecked: defaultChecked,
    onChange: onChange,
    disabled: disabled
  }, rest)), /*#__PURE__*/React.createElement("span", {
    className: "clp-switch__track"
  }), label ? /*#__PURE__*/React.createElement("span", null, label) : null);
}
Object.assign(__ds_scope, { Switch });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/forms/Switch.jsx", error: String((e && e.message) || e) }); }

// components/forms/Textarea.jsx
try { (() => {
function _extends() { return _extends = Object.assign ? Object.assign.bind() : function (n) { for (var e = 1; e < arguments.length; e++) { var t = arguments[e]; for (var r in t) ({}).hasOwnProperty.call(t, r) && (n[r] = t[r]); } return n; }, _extends.apply(null, arguments); }
function Textarea({
  invalid = false,
  rows = 4,
  className = "",
  ...rest
}) {
  return /*#__PURE__*/React.createElement("textarea", _extends({
    rows: rows,
    className: ["clp-input", invalid ? "clp-input--invalid" : "", className].join(" ").trim()
  }, rest));
}
Object.assign(__ds_scope, { Textarea });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/forms/Textarea.jsx", error: String((e && e.message) || e) }); }

// components/navigation/Breadcrumbs.jsx
try { (() => {
function Breadcrumbs({
  items = []
}) {
  return /*#__PURE__*/React.createElement("nav", {
    className: "clp-crumbs",
    "aria-label": "Breadcrumb"
  }, items.map((it, i) => {
    const last = i === items.length - 1;
    return /*#__PURE__*/React.createElement(React.Fragment, {
      key: i
    }, last ? /*#__PURE__*/React.createElement("span", {
      className: "is-current"
    }, it.label) : /*#__PURE__*/React.createElement("a", {
      href: it.href || "#",
      onClick: it.onClick
    }, it.label), last ? null : /*#__PURE__*/React.createElement("span", {
      className: "clp-crumbs__sep"
    }, "\u25C6"));
  }));
}
Object.assign(__ds_scope, { Breadcrumbs });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/navigation/Breadcrumbs.jsx", error: String((e && e.message) || e) }); }

// components/navigation/Pagination.jsx
try { (() => {
const Ar = ({
  flip
}) => /*#__PURE__*/React.createElement("svg", {
  width: "14",
  height: "14",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: "2",
  strokeLinecap: "round",
  style: flip ? {
    transform: "scaleX(-1)"
  } : null
}, /*#__PURE__*/React.createElement("path", {
  d: "m9 6 6 6-6 6"
}));
function Pagination({
  page = 1,
  pageCount = 1,
  onChange
}) {
  const go = p => onChange && onChange(Math.max(1, Math.min(pageCount, p)));
  let pages = [];
  if (pageCount <= 7) {
    for (let i = 1; i <= pageCount; i++) pages.push(i);
  } else {
    pages = [1];
    if (page > 3) pages.push("…");
    for (let i = Math.max(2, page - 1); i <= Math.min(pageCount - 1, page + 1); i++) pages.push(i);
    if (page < pageCount - 2) pages.push("…");
    pages.push(pageCount);
  }
  return /*#__PURE__*/React.createElement("nav", {
    className: "clp-pager",
    "aria-label": "Pagination"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "clp-pager__btn",
    disabled: page <= 1,
    onClick: () => go(page - 1),
    "aria-label": "Previous"
  }, /*#__PURE__*/React.createElement(Ar, {
    flip: true
  })), pages.map((p, i) => p === "…" ? /*#__PURE__*/React.createElement("span", {
    key: "g" + i,
    className: "clp-pager__gap"
  }, "\u2026") : /*#__PURE__*/React.createElement("button", {
    key: p,
    type: "button",
    className: ["clp-pager__btn", p === page ? "is-active" : ""].join(" ").trim(),
    onClick: () => go(p)
  }, p)), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "clp-pager__btn",
    disabled: page >= pageCount,
    onClick: () => go(page + 1),
    "aria-label": "Next"
  }, /*#__PURE__*/React.createElement(Ar, null)));
}
Object.assign(__ds_scope, { Pagination });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/navigation/Pagination.jsx", error: String((e && e.message) || e) }); }

// components/navigation/SideNav.jsx
try { (() => {
function SideNav({
  sections = [],
  value,
  onChange,
  header,
  footer,
  style
}) {
  return /*#__PURE__*/React.createElement("nav", {
    className: "clp-sidenav",
    style: style
  }, header ? /*#__PURE__*/React.createElement("div", {
    className: "clp-sidenav__brand"
  }, header) : null, sections.map((s, i) => /*#__PURE__*/React.createElement(React.Fragment, {
    key: i
  }, s.label ? /*#__PURE__*/React.createElement("div", {
    className: "clp-sidenav__label"
  }, s.label) : null, s.items.map(it => /*#__PURE__*/React.createElement("button", {
    key: it.id,
    type: "button",
    className: ["clp-sidenav__item", value === it.id ? "is-active" : ""].join(" ").trim(),
    onClick: () => onChange && onChange(it.id)
  }, it.icon || null, /*#__PURE__*/React.createElement("span", null, it.label), it.end ? /*#__PURE__*/React.createElement("span", {
    className: "clp-sidenav__end"
  }, it.end) : null)))), footer ? /*#__PURE__*/React.createElement("div", {
    className: "clp-sidenav__foot"
  }, footer) : null);
}
Object.assign(__ds_scope, { SideNav });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/navigation/SideNav.jsx", error: String((e && e.message) || e) }); }

// components/navigation/Tabs.jsx
try { (() => {
function Tabs({
  items = [],
  value,
  onChange,
  variant = "underline"
}) {
  return /*#__PURE__*/React.createElement("div", {
    className: ["clp-tabs", variant === "contained" ? "clp-tabs--contained" : ""].join(" ").trim(),
    role: "tablist"
  }, items.map(t => /*#__PURE__*/React.createElement("button", {
    key: t.id,
    type: "button",
    role: "tab",
    disabled: t.disabled,
    "aria-selected": value === t.id,
    className: ["clp-tab", value === t.id ? "is-active" : ""].join(" ").trim(),
    onClick: () => onChange && onChange(t.id)
  }, t.icon || null, t.label)));
}
Object.assign(__ds_scope, { Tabs });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/navigation/Tabs.jsx", error: String((e && e.message) || e) }); }

// components/navigation/TopBar.jsx
try { (() => {
function TopBar({
  left,
  actions,
  style
}) {
  return /*#__PURE__*/React.createElement("header", {
    className: "clp-topbar",
    style: style
  }, /*#__PURE__*/React.createElement("div", {
    className: "clp-topbar__side"
  }, left), /*#__PURE__*/React.createElement("div", {
    className: "clp-topbar__side"
  }, actions));
}
Object.assign(__ds_scope, { TopBar });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/navigation/TopBar.jsx", error: String((e && e.message) || e) }); }

// components/surfaces/Card.jsx
try { (() => {
function Card({
  title,
  subtitle,
  actions,
  footer,
  hover = false,
  padded = true,
  className = "",
  style,
  children
}) {
  const hasHead = title || subtitle || actions;
  return /*#__PURE__*/React.createElement("div", {
    className: ["clp-card", hover ? "clp-card--hover" : "", className].join(" ").trim(),
    style: style
  }, hasHead ? /*#__PURE__*/React.createElement("div", {
    className: "clp-card__head"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    className: "clp-card__title"
  }, title), subtitle ? /*#__PURE__*/React.createElement("div", {
    className: "clp-card__sub"
  }, subtitle) : null), actions ? /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 6
    }
  }, actions) : null) : null, padded ? /*#__PURE__*/React.createElement("div", {
    className: "clp-card__body"
  }, children) : children, footer ? /*#__PURE__*/React.createElement("div", {
    className: "clp-card__foot"
  }, footer) : null);
}
Object.assign(__ds_scope, { Card });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/surfaces/Card.jsx", error: String((e && e.message) || e) }); }

// components/surfaces/Frame.jsx
try { (() => {
function Frame({
  corners = "top",
  wash = false,
  chamfer,
  padding,
  className = "",
  style,
  children
}) {
  return /*#__PURE__*/React.createElement("div", {
    className: ["clp-frame", corners === "all" ? "clp-frame--all" : "", wash ? "clp-frame--wash" : "", className].join(" ").trim(),
    style: {
      ...(chamfer ? {
        "--ch": chamfer + "px"
      } : null),
      ...style
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "clp-frame__inner",
    style: padding !== undefined ? {
      padding
    } : null
  }, children));
}
Object.assign(__ds_scope, { Frame });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/surfaces/Frame.jsx", error: String((e && e.message) || e) }); }

// components/surfaces/Menu.jsx
try { (() => {
function Menu({
  trigger,
  items = [],
  align = "left",
  defaultOpen = false
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return /*#__PURE__*/React.createElement("div", {
    className: "clp-menu"
  }, /*#__PURE__*/React.createElement("span", {
    onClick: () => setOpen(o => !o)
  }, trigger), open ? /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: {
      position: "fixed",
      inset: 0,
      zIndex: 55
    },
    onClick: () => setOpen(false)
  }), /*#__PURE__*/React.createElement("div", {
    className: ["clp-menu__panel", align === "right" ? "clp-menu__panel--right" : ""].join(" ").trim(),
    role: "menu"
  }, items.map((it, i) => it.divider ? /*#__PURE__*/React.createElement("div", {
    key: i,
    className: "clp-menu__div"
  }) : /*#__PURE__*/React.createElement("button", {
    key: i,
    type: "button",
    role: "menuitem",
    className: ["clp-menu__item", it.danger ? "is-danger" : ""].join(" ").trim(),
    onClick: () => {
      setOpen(false);
      it.onSelect && it.onSelect();
    }
  }, it.icon || null, it.label)))) : null);
}
Object.assign(__ds_scope, { Menu });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/surfaces/Menu.jsx", error: String((e && e.message) || e) }); }

// components/surfaces/Modal.jsx
try { (() => {
function Modal({
  open = false,
  onClose,
  title,
  footer,
  size = "md",
  children
}) {
  if (!open) return null;
  return /*#__PURE__*/React.createElement("div", {
    className: "clp-modal-scrim",
    onClick: onClose
  }, /*#__PURE__*/React.createElement("div", {
    className: ["clp-modal", size !== "md" ? "clp-modal--" + size : ""].join(" ").trim(),
    role: "dialog",
    "aria-modal": "true",
    onClick: e => e.stopPropagation()
  }, /*#__PURE__*/React.createElement("div", {
    className: "clp-modal__head"
  }, /*#__PURE__*/React.createElement("div", {
    className: "clp-modal__title"
  }, title), onClose ? /*#__PURE__*/React.createElement("button", {
    type: "button",
    "aria-label": "Close",
    onClick: onClose,
    className: "clp-iconbtn clp-iconbtn--ghost clp-iconbtn--sm"
  }, /*#__PURE__*/React.createElement("svg", {
    width: "15",
    height: "15",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "2",
    strokeLinecap: "round"
  }, /*#__PURE__*/React.createElement("path", {
    d: "m6 6 12 12M18 6 6 18"
  }))) : null), /*#__PURE__*/React.createElement("div", {
    className: "clp-modal__body"
  }, children), footer ? /*#__PURE__*/React.createElement("div", {
    className: "clp-modal__foot"
  }, footer) : null));
}
Object.assign(__ds_scope, { Modal });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/surfaces/Modal.jsx", error: String((e && e.message) || e) }); }

// ui_kits/app/AppShell.jsx
try { (() => {
function AppShell({
  route,
  onRoute,
  crumbs,
  actions,
  onLogout,
  children
}) {
  const {
    SideNav,
    TopBar,
    Breadcrumbs,
    IconButton,
    Avatar,
    Input,
    Badge,
    Menu,
    Tooltip
  } = window.CleopatraDesignSystem_e9996c;
  const I = window.ClpIcons;
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      height: "100vh",
      overflow: "hidden"
    }
  }, /*#__PURE__*/React.createElement(SideNav, {
    value: route,
    onChange: onRoute,
    header: /*#__PURE__*/React.createElement("span", {
      style: {
        display: "flex",
        alignItems: "center",
        gap: 10
      }
    }, /*#__PURE__*/React.createElement("img", {
      src: "../../assets/mark.svg",
      width: "22",
      height: "22",
      alt: ""
    }), /*#__PURE__*/React.createElement("span", {
      className: "clp-brand",
      style: {
        fontSize: 13,
        color: "var(--text-1)"
      }
    }, "Cleopatra")),
    sections: [{
      label: "Overview",
      items: [{
        id: "dashboard",
        label: "Dashboard",
        icon: I.home
      }, {
        id: "insights",
        label: "Insights",
        icon: I.chart,
        end: /*#__PURE__*/React.createElement(Badge, {
          tone: "gold"
        }, "3")
      }, {
        id: "reports",
        label: "Reports",
        icon: I.doc
      }]
    }, {
      label: "Ledger",
      items: [{
        id: "contracts",
        label: "Contracts",
        icon: I.scroll
      }, {
        id: "treasury",
        label: "Treasury",
        icon: I.vault
      }, {
        id: "council",
        label: "Council",
        icon: I.users
      }]
    }, {
      label: "System",
      items: [{
        id: "settings",
        label: "Settings",
        icon: I.gear
      }]
    }],
    footer: /*#__PURE__*/React.createElement("div", {
      style: {
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "2px 10px"
      }
    }, /*#__PURE__*/React.createElement(Avatar, {
      name: "Naya Hassan",
      size: 32,
      status: "online"
    }), /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1,
        minWidth: 0
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 13,
        fontWeight: 500,
        whiteSpace: "nowrap"
      }
    }, "Naya Hassan"), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        color: "var(--text-3)"
      }
    }, "Sovereign plan")), /*#__PURE__*/React.createElement(Tooltip, {
      content: "Sign out"
    }, /*#__PURE__*/React.createElement(IconButton, {
      icon: I.logout,
      label: "Sign out",
      size: "sm",
      onClick: onLogout
    })))
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      display: "flex",
      flexDirection: "column",
      minWidth: 0
    }
  }, /*#__PURE__*/React.createElement(TopBar, {
    left: /*#__PURE__*/React.createElement(Breadcrumbs, {
      items: crumbs
    }),
    actions: /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement(Input, {
      size: "sm",
      placeholder: "Search\u2026",
      leading: I.search,
      style: {
        width: 200
      }
    }), /*#__PURE__*/React.createElement(Tooltip, {
      content: "Notifications"
    }, /*#__PURE__*/React.createElement(IconButton, {
      icon: I.bell,
      label: "Notifications"
    })), /*#__PURE__*/React.createElement(Tooltip, {
      content: "Help"
    }, /*#__PURE__*/React.createElement(IconButton, {
      icon: I.help,
      label: "Help"
    })), actions, /*#__PURE__*/React.createElement(Menu, {
      align: "right",
      trigger: /*#__PURE__*/React.createElement("span", {
        style: {
          cursor: "pointer",
          display: "inline-flex"
        }
      }, /*#__PURE__*/React.createElement(Avatar, {
        name: "Naya Hassan",
        size: 32
      })),
      items: [{
        label: "Profile",
        icon: I.users,
        onSelect: () => onRoute("settings")
      }, {
        label: "Settings",
        icon: I.gear,
        onSelect: () => onRoute("settings")
      }, {
        divider: true
      }, {
        label: "Sign out",
        icon: I.logout,
        danger: true,
        onSelect: onLogout
      }]
    }))
  }), /*#__PURE__*/React.createElement("main", {
    style: {
      flex: 1,
      overflowY: "auto",
      padding: "28px 32px",
      background: "var(--bg)"
    }
  }, children)));
}
window.AppShell = AppShell;
})(); } catch (e) { __ds_ns.__errors.push({ path: "ui_kits/app/AppShell.jsx", error: String((e && e.message) || e) }); }

// ui_kits/app/DashboardScreen.jsx
try { (() => {
function DashboardScreen({
  toast,
  openDraft
}) {
  const {
    Card,
    Frame,
    Stat,
    Chart,
    Table,
    Badge,
    Button,
    IconButton,
    Menu,
    Tabs,
    Pagination,
    Avatar
  } = window.CleopatraDesignSystem_e9996c;
  const I = window.ClpIcons;
  const [range, setRange] = React.useState("m");
  const [page, setPage] = React.useState(1);
  const rows = [{
    id: 1,
    name: "Nile Shipping Accord",
    party: "Ptolemy & Sons",
    value: "$412,000",
    due: "12 Sep 2026",
    status: "Active",
    tone: "ok"
  }, {
    id: 2,
    name: "Granary Lease — Memphis",
    party: "Housemaster Ani",
    value: "$88,500",
    due: "01 Sep 2026",
    status: "Pending",
    tone: "warn"
  }, {
    id: 3,
    name: "Cedar Import Charter",
    party: "Byblos Trading Co.",
    value: "$1,204,900",
    due: "28 Aug 2026",
    status: "Overdue",
    tone: "danger"
  }, {
    id: 4,
    name: "Scribe Guild Retainer",
    party: "House of Thoth",
    value: "$36,200",
    due: "30 Sep 2026",
    status: "Active",
    tone: "ok"
  }, {
    id: 5,
    name: "Harbor Dues — Alexandria",
    party: "Port Authority",
    value: "$220,750",
    due: "15 Oct 2026",
    status: "Draft",
    tone: "neutral"
  }];
  const data = {
    w: [{
      label: "Mon",
      value: 31
    }, {
      label: "Tue",
      value: 29
    }, {
      label: "Wed",
      value: 36
    }, {
      label: "Thu",
      value: 33
    }, {
      label: "Fri",
      value: 44,
      accent: true
    }, {
      label: "Sat",
      value: 22
    }, {
      label: "Sun",
      value: 18
    }],
    m: [{
      label: "W1",
      value: 118
    }, {
      label: "W2",
      value: 132
    }, {
      label: "W3",
      value: 126
    }, {
      label: "W4",
      value: 151,
      accent: true
    }],
    q: [{
      label: "Mar",
      value: 310
    }, {
      label: "Apr",
      value: 365
    }, {
      label: "May",
      value: 402
    }, {
      label: "Jun",
      value: 388
    }, {
      label: "Jul",
      value: 452,
      accent: true
    }, {
      label: "Aug",
      value: 431
    }]
  };
  return /*#__PURE__*/React.createElement("div", {
    "data-screen-label": "Dashboard",
    style: {
      display: "flex",
      flexDirection: "column",
      gap: 24,
      maxWidth: 1120,
      margin: "0 auto"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "flex-end",
      gap: 16
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h1", {
    style: {
      fontSize: 28
    }
  }, "Good afternoon, Naya"), /*#__PURE__*/React.createElement("p", {
    style: {
      color: "var(--text-2)",
      fontSize: 14,
      marginTop: 4
    }
  }, "Here is the state of the realm as of 24 Aug, 14:32.")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 10
    }
  }, /*#__PURE__*/React.createElement(Button, {
    variant: "secondary",
    iconLeft: I.download
  }, "Export"), /*#__PURE__*/React.createElement(Button, {
    iconLeft: I.plus,
    onClick: openDraft
  }, "Draft contract"))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "repeat(4,1fr)",
      gap: 16
    }
  }, /*#__PURE__*/React.createElement(Card, null, /*#__PURE__*/React.createElement(Stat, {
    label: "Revenue",
    value: "$2.84M",
    delta: "12.4%",
    trend: "up",
    hint: "vs last quarter"
  })), /*#__PURE__*/React.createElement(Card, null, /*#__PURE__*/React.createElement(Stat, {
    label: "Outstanding",
    value: "$1.29M",
    delta: "4.2%",
    trend: "down",
    hint: "collections improving"
  })), /*#__PURE__*/React.createElement(Card, null, /*#__PURE__*/React.createElement(Stat, {
    label: "Contracts",
    value: "86",
    delta: "2",
    trend: "up",
    hint: "3 pending signature"
  })), /*#__PURE__*/React.createElement(Card, null, /*#__PURE__*/React.createElement(Stat, {
    label: "Council members",
    value: "1,204",
    delta: "0.0%",
    trend: "flat",
    hint: "steady"
  }))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "2fr 1fr",
      gap: 16,
      alignItems: "stretch"
    }
  }, /*#__PURE__*/React.createElement(Card, {
    title: "Treasury inflow",
    subtitle: "Thousands USD",
    actions: /*#__PURE__*/React.createElement(Tabs, {
      variant: "contained",
      value: range,
      onChange: setRange,
      items: [{
        id: "w",
        label: "Week"
      }, {
        id: "m",
        label: "Month"
      }, {
        id: "q",
        label: "Quarter"
      }]
    })
  }, /*#__PURE__*/React.createElement(Chart, {
    type: "bar",
    height: 190,
    data: data[range]
  })), /*#__PURE__*/React.createElement(Frame, {
    wash: true,
    style: {
      display: "flex"
    },
    padding: 24
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      gap: 12,
      height: "100%"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: "var(--accent-text)"
    }
  }, I.eye), /*#__PURE__*/React.createElement("span", {
    style: {
      fontWeight: 600,
      fontSize: 15
    }
  }, "Oracle briefing"), /*#__PURE__*/React.createElement(Badge, {
    tone: "gold"
  }, "Premium")), /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 13,
      color: "var(--text-2)",
      lineHeight: 1.6
    }
  }, "Cedar Import Charter is 4 days overdue; historical pattern suggests settlement within a week of a formal notice."), /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 13,
      color: "var(--text-2)",
      lineHeight: 1.6
    }
  }, "July inflow ran 16% above trend \u2014 consider moving surplus to the grain reserve."), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: "auto"
    }
  }, /*#__PURE__*/React.createElement(Button, {
    variant: "ghost",
    size: "sm",
    onClick: () => toast("info", "Oracle", "Full briefing opens in the Insights tab.")
  }, "Open oracle"))))), /*#__PURE__*/React.createElement(Card, {
    padded: false,
    title: "Contracts",
    subtitle: "5 of 86",
    actions: /*#__PURE__*/React.createElement(Menu, {
      align: "right",
      trigger: /*#__PURE__*/React.createElement(IconButton, {
        icon: I.more,
        label: "Table options"
      }),
      items: [{
        label: "Refresh",
        onSelect: () => toast("ok", "Refreshed", "Ledger is current as of now.")
      }, {
        label: "Export CSV",
        icon: I.download,
        onSelect: () => toast("ok", "Report exported", "ledger-q3.csv is ready.")
      }, {
        divider: true
      }, {
        label: "Archive view",
        danger: true
      }]
    })
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: "12px 0 0"
    }
  }, /*#__PURE__*/React.createElement(Table, {
    selectable: true,
    rowKey: "id",
    onRowClick: r => toast("info", r.name, "Opening contract " + r.id + "…"),
    columns: [{
      key: "name",
      label: "Contract",
      render: r => /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", {
        style: {
          fontWeight: 500
        }
      }, r.name), /*#__PURE__*/React.createElement("span", {
        className: "clp-table__sub"
      }, r.party))
    }, {
      key: "value",
      label: "Value",
      align: "num"
    }, {
      key: "due",
      label: "Due",
      render: r => /*#__PURE__*/React.createElement("span", {
        style: {
          fontSize: 13,
          color: "var(--text-2)"
        }
      }, r.due)
    }, {
      key: "status",
      label: "Status",
      align: "right",
      render: r => /*#__PURE__*/React.createElement(Badge, {
        tone: r.tone,
        dot: true
      }, r.status)
    }],
    rows: rows
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      padding: "12px 14px"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: "var(--text-3)"
    }
  }, "Showing 1\u20135 of 86"), /*#__PURE__*/React.createElement(Pagination, {
    page: page,
    pageCount: 18,
    onChange: setPage
  })))));
}
window.DashboardScreen = DashboardScreen;
})(); } catch (e) { __ds_ns.__errors.push({ path: "ui_kits/app/DashboardScreen.jsx", error: String((e && e.message) || e) }); }

// ui_kits/app/LoginScreen.jsx
try { (() => {
function LoginScreen({
  onLogin
}) {
  const {
    Button,
    Field,
    Input,
    Checkbox,
    IconButton
  } = window.CleopatraDesignSystem_e9996c;
  const I = window.ClpIcons;
  const [show, setShow] = React.useState(false);
  return /*#__PURE__*/React.createElement("div", {
    "data-screen-label": "Login",
    style: {
      display: "flex",
      height: "100vh"
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "clp-texture",
    style: {
      flex: "1 1 46%",
      background: "linear-gradient(200deg,var(--obsidian-850),var(--bg-sunken))",
      display: "flex",
      flexDirection: "column",
      justifyContent: "space-between",
      padding: "48px 56px",
      borderRight: "1px solid var(--border-1)",
      position: "relative",
      overflow: "hidden"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 1,
      background: "var(--line-gold-fade)"
    }
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("img", {
    src: "../../assets/mark.svg",
    width: "26",
    height: "26",
    alt: ""
  }), /*#__PURE__*/React.createElement("span", {
    className: "clp-brand",
    style: {
      fontSize: 14,
      color: "var(--text-1)"
    }
  }, "Cleopatra")), /*#__PURE__*/React.createElement("div", {
    style: {
      maxWidth: 420
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "clp-display",
    style: {
      fontSize: "var(--fs-display)",
      lineHeight: "var(--lh-tight)",
      color: "var(--text-1)"
    }
  }, "Rule your ", /*#__PURE__*/React.createElement("span", {
    style: {
      color: "var(--gold-400)"
    }
  }, "ledger"), ", not the other way around."), /*#__PURE__*/React.createElement("p", {
    style: {
      marginTop: 18,
      color: "var(--text-2)",
      fontSize: 15,
      maxWidth: 360
    }
  }, "Contracts, treasury and counsel \u2014 gathered into one quiet, sovereign surface."), /*#__PURE__*/React.createElement("hr", {
    className: "clp-hairline",
    style: {
      margin: "28px 0 0",
      width: 180,
      marginLeft: 0
    }
  })), /*#__PURE__*/React.createElement("div", {
    className: "clp-caps",
    style: {
      letterSpacing: "var(--ls-caps)"
    }
  }, "Alexandria \xB7 Est. MMXXVI")), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: "1 1 54%",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: 32
    }
  }, /*#__PURE__*/React.createElement("form", {
    onSubmit: e => {
      e.preventDefault();
      onLogin();
    },
    style: {
      width: 380,
      display: "flex",
      flexDirection: "column",
      gap: 18
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h2", {
    style: {
      fontSize: 26
    }
  }, "Welcome back"), /*#__PURE__*/React.createElement("p", {
    style: {
      color: "var(--text-2)",
      fontSize: 14,
      marginTop: 6
    }
  }, "Enter the palace. Your council awaits.")), /*#__PURE__*/React.createElement(Field, {
    label: "Email",
    htmlFor: "em"
  }, /*#__PURE__*/React.createElement(Input, {
    id: "em",
    type: "email",
    placeholder: "you@company.com",
    leading: I.mail,
    defaultValue: "naya@cleopatra.app"
  })), /*#__PURE__*/React.createElement(Field, {
    label: "Password",
    htmlFor: "pw"
  }, /*#__PURE__*/React.createElement(Input, {
    id: "pw",
    type: show ? "text" : "password",
    placeholder: "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022",
    leading: I.lock,
    defaultValue: "nileblue",
    trailing: /*#__PURE__*/React.createElement(IconButton, {
      size: "sm",
      icon: show ? I.eyeOff : I.eye,
      label: show ? "Hide password" : "Show password",
      onClick: () => setShow(s => !s)
    })
  })), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center"
    }
  }, /*#__PURE__*/React.createElement(Checkbox, {
    label: "Remember me",
    defaultChecked: true
  }), /*#__PURE__*/React.createElement("a", {
    href: "#",
    onClick: e => e.preventDefault(),
    style: {
      fontSize: 13
    }
  }, "Forgot password?")), /*#__PURE__*/React.createElement(Button, {
    type: "submit",
    size: "lg",
    fullWidth: true
  }, "Enter"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("hr", {
    className: "clp-hairline",
    style: {
      flex: 1,
      margin: 0
    }
  }), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: "var(--text-3)",
      letterSpacing: ".1em"
    }
  }, "OR"), /*#__PURE__*/React.createElement("hr", {
    className: "clp-hairline",
    style: {
      flex: 1,
      margin: 0
    }
  })), /*#__PURE__*/React.createElement(Button, {
    variant: "secondary",
    fullWidth: true,
    onClick: onLogin
  }, "Continue with SSO"), /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12,
      color: "var(--text-3)",
      textAlign: "center"
    }
  }, "No account? ", /*#__PURE__*/React.createElement("a", {
    href: "#",
    onClick: e => e.preventDefault()
  }, "Request an invitation")))));
}
window.LoginScreen = LoginScreen;
})(); } catch (e) { __ds_ns.__errors.push({ path: "ui_kits/app/LoginScreen.jsx", error: String((e && e.message) || e) }); }

// ui_kits/app/SettingsScreen.jsx
try { (() => {
function SettingsScreen({
  toast
}) {
  const {
    Card,
    Tabs,
    Field,
    Input,
    Textarea,
    Select,
    Switch,
    Radio,
    Slider,
    Button,
    Avatar,
    Badge,
    Progress,
    Alert,
    Modal
  } = window.CleopatraDesignSystem_e9996c;
  const I = window.ClpIcons;
  const [tab, setTab] = React.useState("profile");
  const [confirm, setConfirm] = React.useState(false);
  return /*#__PURE__*/React.createElement("div", {
    "data-screen-label": "Settings",
    style: {
      display: "flex",
      flexDirection: "column",
      gap: 24,
      maxWidth: 860,
      margin: "0 auto"
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h1", {
    style: {
      fontSize: 28
    }
  }, "Settings"), /*#__PURE__*/React.createElement("p", {
    style: {
      color: "var(--text-2)",
      fontSize: 14,
      marginTop: 4
    }
  }, "Your profile, notifications and billing.")), /*#__PURE__*/React.createElement(Tabs, {
    value: tab,
    onChange: setTab,
    items: [{
      id: "profile",
      label: "Profile"
    }, {
      id: "notifications",
      label: "Notifications"
    }, {
      id: "billing",
      label: "Billing"
    }]
  }), tab === "profile" ? /*#__PURE__*/React.createElement(Card, {
    title: "Profile",
    subtitle: "How you appear to your council",
    footer: /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement(Button, {
      variant: "ghost"
    }, "Cancel"), /*#__PURE__*/React.createElement(Button, {
      onClick: () => toast("ok", "Profile saved", "Your changes are live.")
    }, "Save changes"))
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      gap: 18
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 16
    }
  }, /*#__PURE__*/React.createElement(Avatar, {
    name: "Naya Hassan",
    size: 56
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8
    }
  }, /*#__PURE__*/React.createElement(Button, {
    variant: "secondary",
    size: "sm"
  }, "Upload photo"), /*#__PURE__*/React.createElement(Button, {
    variant: "ghost",
    size: "sm"
  }, "Remove"))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "1fr 1fr",
      gap: 16
    }
  }, /*#__PURE__*/React.createElement(Field, {
    label: "First name"
  }, /*#__PURE__*/React.createElement(Input, {
    defaultValue: "Naya"
  })), /*#__PURE__*/React.createElement(Field, {
    label: "Last name"
  }, /*#__PURE__*/React.createElement(Input, {
    defaultValue: "Hassan"
  })), /*#__PURE__*/React.createElement(Field, {
    label: "Email",
    hint: "Used for sign-in and receipts."
  }, /*#__PURE__*/React.createElement(Input, {
    type: "email",
    defaultValue: "naya@cleopatra.app",
    leading: I.mail
  })), /*#__PURE__*/React.createElement(Field, {
    label: "Role"
  }, /*#__PURE__*/React.createElement(Select, {
    defaultValue: "admin",
    options: [{
      value: "admin",
      label: "Administrator"
    }, {
      value: "scribe",
      label: "Scribe"
    }, {
      value: "viewer",
      label: "Viewer"
    }]
  }))), /*#__PURE__*/React.createElement(Field, {
    label: "Bio",
    hint: "Visible to your council only."
  }, /*#__PURE__*/React.createElement(Textarea, {
    rows: 3,
    defaultValue: "Steward of the Alexandria ledger."
  })))) : null, tab === "notifications" ? /*#__PURE__*/React.createElement(Card, {
    title: "Notifications",
    subtitle: "When Cleopatra may speak",
    footer: /*#__PURE__*/React.createElement(Button, {
      onClick: () => toast("ok", "Preferences saved", "Notification rules updated.")
    }, "Save preferences")
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      gap: 20
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      gap: 12
    }
  }, /*#__PURE__*/React.createElement(Switch, {
    label: "Contract status changes",
    defaultChecked: true
  }), /*#__PURE__*/React.createElement(Switch, {
    label: "Treasury threshold alerts",
    defaultChecked: true
  }), /*#__PURE__*/React.createElement(Switch, {
    label: "Oracle briefings"
  }), /*#__PURE__*/React.createElement(Switch, {
    label: "Council mentions",
    defaultChecked: true
  })), /*#__PURE__*/React.createElement("hr", {
    className: "clp-hairline",
    style: {
      margin: 0
    }
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("span", {
    className: "clp-caps"
  }, "Digest frequency"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 20
    }
  }, /*#__PURE__*/React.createElement(Radio, {
    name: "digest",
    label: "Daily"
  }), /*#__PURE__*/React.createElement(Radio, {
    name: "digest",
    label: "Weekly",
    defaultChecked: true
  }), /*#__PURE__*/React.createElement(Radio, {
    name: "digest",
    label: "Monthly"
  }))), /*#__PURE__*/React.createElement(Field, {
    label: "Quiet hours end",
    hint: "No notifications before this hour."
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      maxWidth: 320
    }
  }, /*#__PURE__*/React.createElement(Slider, {
    min: 5,
    max: 12,
    defaultValue: 8,
    showValue: true,
    unit: ":00"
  }))))) : null, tab === "billing" ? /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      gap: 16
    }
  }, /*#__PURE__*/React.createElement(Alert, {
    tone: "warn",
    title: "Payment method expiring",
    onDismiss: () => {}
  }, "Your card ending 4021 expires this month. Update it before 1 September."), /*#__PURE__*/React.createElement(Card, {
    title: "Plan",
    subtitle: "Billed annually"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "grid",
      gridTemplateColumns: "1fr 1fr 1fr",
      gap: 12
    }
  }, [{
    n: "Scribe",
    p: "$29",
    d: "For a single steward",
    cur: false
  }, {
    n: "Consul",
    p: "$79",
    d: "Small councils, 5 seats",
    cur: false
  }, {
    n: "Sovereign",
    p: "$199",
    d: "Full palace, unlimited seats",
    cur: true
  }].map(pl => /*#__PURE__*/React.createElement("div", {
    key: pl.n,
    style: {
      border: "1px solid " + (pl.cur ? "var(--border-gold)" : "var(--border-1)"),
      borderRadius: "var(--r-md)",
      padding: 16,
      display: "flex",
      flexDirection: "column",
      gap: 8,
      background: pl.cur ? "var(--gold-wash)" : "transparent"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontWeight: 600,
      fontSize: 14
    }
  }, pl.n), pl.cur ? /*#__PURE__*/React.createElement(Badge, {
    tone: "gold"
  }, "Current") : null), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("span", {
    className: "clp-num",
    style: {
      fontSize: 22,
      fontWeight: 500
    }
  }, pl.p), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: "var(--text-3)"
    }
  }, " /mo")), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: "var(--text-2)"
    }
  }, pl.d), pl.cur ? /*#__PURE__*/React.createElement(Button, {
    size: "sm",
    variant: "ghost",
    disabled: true
  }, "Selected") : /*#__PURE__*/React.createElement(Button, {
    size: "sm",
    variant: "secondary",
    onClick: () => toast("info", "Plan change", "A steward will confirm your change by email.")
  }, "Switch"))))), /*#__PURE__*/React.createElement(Card, {
    title: "Usage"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      gap: 16
    }
  }, /*#__PURE__*/React.createElement(Progress, {
    label: "Document storage",
    value: 62,
    showValue: true
  }), /*#__PURE__*/React.createElement(Progress, {
    label: "Oracle queries",
    value: 31,
    showValue: true
  }))), /*#__PURE__*/React.createElement(Card, {
    title: "Danger zone",
    subtitle: "Irreversible actions"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 16
    }
  }, /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 13,
      color: "var(--text-2)",
      maxWidth: 420
    }
  }, "Archiving the workspace seals the ledger and revokes all council access."), /*#__PURE__*/React.createElement(Button, {
    variant: "danger",
    onClick: () => setConfirm(true)
  }, "Archive workspace"))), /*#__PURE__*/React.createElement(Modal, {
    open: confirm,
    onClose: () => setConfirm(false),
    title: "Archive workspace",
    footer: /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement(Button, {
      variant: "ghost",
      onClick: () => setConfirm(false)
    }, "Cancel"), /*#__PURE__*/React.createElement(Button, {
      variant: "danger",
      onClick: () => {
        setConfirm(false);
        toast("danger", "Workspace archived", "The ledger has been sealed.");
      }
    }, "Archive"))
  }, "Type is not required \u2014 this is a demonstration. Archiving seals all 86 contracts and cannot be undone.")) : null);
}
window.SettingsScreen = SettingsScreen;
})(); } catch (e) { __ds_ns.__errors.push({ path: "ui_kits/app/SettingsScreen.jsx", error: String((e && e.message) || e) }); }

// ui_kits/app/icons.jsx
try { (() => {
const _i = (p, extra) => React.createElement("svg", {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  ...extra,
  dangerouslySetInnerHTML: {
    __html: p
  }
});
window.ClpIcons = {
  search: _i('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  bell: _i('<path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  home: _i('<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7h-6v7H4a1 1 0 0 1-1-1Z"/>'),
  chart: _i('<path d="M4 20V10M10 20V4M16 20v-8M21 20H3"/>'),
  doc: _i('<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8Z"/><path d="M14 3v5h5"/>'),
  scroll: _i('<path d="M8 21h10a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v14a2 2 0 0 1-4 0v-2h4"/><path d="M11 8h5M11 12h5"/>'),
  vault: _i('<rect x="3" y="4" width="18" height="16" rx="1.5"/><circle cx="12" cy="12" r="3.5"/><path d="M12 8.5V7M12 17v-1.5M15.5 12H17M7 12h1.5"/>'),
  gear: _i('<circle cx="12" cy="12" r="3"/><path d="M19 12c0-.6.5-1.2 1-1.6-.2-.8-.5-1.5-1-2.2-.6.2-1.3.1-1.8-.3s-.7-1.1-.5-1.7c-.7-.5-1.4-.8-2.2-1-.4.5-1 1-1.6 1s-1.2-.5-1.6-1c-.8.2-1.5.5-2.2 1 .2.6.1 1.3-.4 1.7-.5.5-1.2.6-1.8.4-.5.7-.8 1.4-1 2.2.5.4 1 1 1 1.6s-.5 1.2-1 1.6c.2.8.5 1.5 1 2.2.6-.2 1.3-.1 1.8.3.5.5.6 1.1.4 1.7.7.5 1.4.8 2.2 1 .4-.5 1-1 1.6-1s1.2.5 1.6 1c.8-.2 1.5-.5 2.2-1-.2-.6-.1-1.3.4-1.7.5-.5 1.2-.6 1.8-.4.5-.7.8-1.4 1-2.2-.5-.4-1-1-1-1.6Z"/>'),
  users: _i('<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M17.5 14.6c2 .8 3.5 2.9 3.5 5.4"/>'),
  logout: _i('<path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4"/><path d="m15 8 4 4-4 4M19 12H9"/>'),
  plus: _i('<path d="M12 5v14M5 12h14"/>'),
  more: React.createElement("svg", {
    width: 16,
    height: 16,
    viewBox: "0 0 24 24",
    fill: "currentColor",
    dangerouslySetInnerHTML: {
      __html: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>'
    }
  }),
  download: _i('<path d="M12 4v11m-5-4 5 5 5-5M4 20h16"/>'),
  eye: _i('<path d="M3 12C6 8.5 9 7 12 7s6 1.5 9 5c-3 3.5-6 5-9 5s-6-1.5-9-5Z"/><circle cx="12" cy="12" r="2.4"/>', {
    strokeWidth: 1.5
  }),
  eyeOff: _i('<path d="M3 12C6 8.5 9 7 12 7s6 1.5 9 5c-3 3.5-6 5-9 5s-6-1.5-9-5Z"/><path d="m5 19 14-14"/>', {
    strokeWidth: 1.5
  }),
  sun: _i('<circle cx="12" cy="10" r="5"/><circle cx="12" cy="10" r="1.6" fill="currentColor" stroke="none"/><path d="M4 18.5 Q12 22.5 20 18.5"/>', {
    strokeWidth: 1.5
  }),
  lock: _i('<rect x="5" y="10" width="14" height="10" rx="1.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>'),
  mail: _i('<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="m3 7 9 6 9-6"/>'),
  help: _i('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.7 2.2c-.7.4-1.2 1-1.2 1.8v.5M12 17h.01"/>'),
  card: _i('<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M3 10h18M7 15h4"/>'),
  check: _i('<path d="m5 12.5 5 5 9-11"/>')
};
})(); } catch (e) { __ds_ns.__errors.push({ path: "ui_kits/app/icons.jsx", error: String((e && e.message) || e) }); }

__ds_ns.Button = __ds_scope.Button;

__ds_ns.IconButton = __ds_scope.IconButton;

__ds_ns.Avatar = __ds_scope.Avatar;

__ds_ns.Chart = __ds_scope.Chart;

__ds_ns.Stat = __ds_scope.Stat;

__ds_ns.Table = __ds_scope.Table;

__ds_ns.Alert = __ds_scope.Alert;

__ds_ns.Badge = __ds_scope.Badge;

__ds_ns.EmptyState = __ds_scope.EmptyState;

__ds_ns.Progress = __ds_scope.Progress;

__ds_ns.Skeleton = __ds_scope.Skeleton;

__ds_ns.Spinner = __ds_scope.Spinner;

__ds_ns.Tag = __ds_scope.Tag;

__ds_ns.Toast = __ds_scope.Toast;

__ds_ns.Tooltip = __ds_scope.Tooltip;

__ds_ns.Checkbox = __ds_scope.Checkbox;

__ds_ns.DateInput = __ds_scope.DateInput;

__ds_ns.Field = __ds_scope.Field;

__ds_ns.Input = __ds_scope.Input;

__ds_ns.Radio = __ds_scope.Radio;

__ds_ns.Select = __ds_scope.Select;

__ds_ns.Slider = __ds_scope.Slider;

__ds_ns.Switch = __ds_scope.Switch;

__ds_ns.Textarea = __ds_scope.Textarea;

__ds_ns.Breadcrumbs = __ds_scope.Breadcrumbs;

__ds_ns.Pagination = __ds_scope.Pagination;

__ds_ns.SideNav = __ds_scope.SideNav;

__ds_ns.Tabs = __ds_scope.Tabs;

__ds_ns.TopBar = __ds_scope.TopBar;

__ds_ns.Card = __ds_scope.Card;

__ds_ns.Frame = __ds_scope.Frame;

__ds_ns.Menu = __ds_scope.Menu;

__ds_ns.Modal = __ds_scope.Modal;

})();
