$ErrorActionPreference = "Stop"

$extDir     = "C:\Users\Ducker\.omp\agent\extensions\omp-pet"
$winBinRoot = Join-Path $extDir "bin\win32-x64"
$factoryExe = "C:\Users\Ducker\.omp\omp-pet-app\omp-pet-adapter-0.2.0-win32-x64\payload\bin\win32-x64\e8f33de1d566\omp-pet-runtime.exe"
$wv2Dll     = "C:\Users\Ducker\.omp\omp-pet-app\omp-pet-adapter-0.2.0-win32-x64\payload\bin\win32-x64\e8f33de1d566\WebView2Loader.dll"

$origBytes = [IO.File]::ReadAllBytes($factoryExe)

$cssB64 = [Convert]::ToBase64String($origBytes, 20129952, 2316)
$jsB64  = [Convert]::ToBase64String($origBytes, 20132293, 9920)

$nodeBuilder = @'
const zlib = require("zlib");
const vm = require("vm");

const input = JSON.parse(require("fs").readFileSync(0, "utf8"));
const origJs = zlib.brotliDecompressSync(Buffer.from(input.jsB64, "base64")).toString("utf8");

// 1. Build clean Side-by-Side Horizontal Strip + Left-Bar Rounded-Rect CSS
const newCss = `
@font-face{font-family:OMP Noto Sans SC;src:url(/fonts/NotoSansSC-VF.ttf) format("truetype");font-style:normal;font-weight:100 900;font-display:swap}
:root{color:#f8fafc;font-family:"Microsoft YaHei UI","Microsoft YaHei",sans-serif;font-synthesis:none;text-rendering:optimizeLegibility}
*{box-sizing:border-box;-webkit-user-select:none;user-select:none}
html,body,#app{width:100%;height:100%;margin:0;overflow:hidden;background:transparent}
#app{position:relative;display:flex;align-items:flex-end;justify-content:flex-start;padding:8px}
#pet{width:192px;height:208px;flex:none;cursor:grab;image-rendering:auto;touch-action:none}
#pet:active{cursor:grabbing}
#bubble-stack{
  position:absolute;z-index:3;left:206px;bottom:34px;
  display:flex;width:300px;min-height:148px;max-height:max(0px,calc(100vh - 44px));
  flex-direction:column;justify-content:center;gap:8px;pointer-events:none
}
#bubble{order:-1;font-family:"OMP Noto Sans SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;height:auto;min-height:0;padding:10px 14px 10px 21px}
#bubble::before{
  content:"";position:absolute;left:10px;top:10px;bottom:10px;
  width:3.5px;border-radius:99px;background:var(--bubble-accent)
}
#bubble::after{display:none}
.activity-bubble{
  position:relative;flex-shrink:0;pointer-events:auto;
  --bubble-accent:#818cf8;
  --bubble-outline:var(--bubble-accent);
  width:300px;min-height:32px;padding:7px 12px;
  border:1px solid var(--bubble-outline);border-radius:10px;
  background:rgb(13 18 30 / 90%);background-clip:padding-box;
  color:#f8fafc;transform-origin:0% 50%;transition:background-color .14s ease
}
.activity-bubble.has-outline,.background-stack-layer.has-outline{border-color:transparent}
.bubble-outline{position:absolute;left:-1px;top:-1px;width:calc(100% + 2px);height:calc(100% + 2px);overflow:visible;pointer-events:none;z-index:1}
.bubble-outline rect{stroke:var(--bubble-outline);shape-rendering:geometricPrecision;transition:stroke .14s ease}
.activity-bubble[hidden],#empty[hidden],#state[hidden],#bubble-stack[hidden],#pet-controls[hidden],#background-group[hidden],#background-bubbles[hidden],.activity-bubble p[hidden]{display:none}
.activity-bubble[data-kind=info],.activity-bubble[data-kind=tool]{--bubble-accent:#818cf8}
.activity-bubble[data-kind=completed],.activity-bubble[data-kind=success]{--bubble-accent:#34d399}
.activity-bubble[data-kind=completed]{cursor:pointer}
.activity-bubble[data-kind=review]{--bubble-accent:#22d3ee}
.activity-bubble[data-kind=approval]{--bubble-accent:#fbbf24}
.activity-bubble[data-kind=error]{--bubble-accent:#f87171}
.activity-bubble[data-kind=retry]{--bubble-accent:#c084fc}
#bubble header{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:10px}
#bubble-title{
  display:-webkit-box;overflow:hidden;min-width:0;font-size:13.5px;font-weight:700;color:#f8fafc;
  line-height:1.42;max-height:2.84em;white-space:normal;overflow-wrap:anywhere;-webkit-box-orient:vertical;-webkit-line-clamp:2
}
#bubble time{
  padding:1px 0 0;background:transparent;color:var(--bubble-accent);
  font-family:Consolas,"JetBrains Mono",monospace;font-size:11px;font-weight:700;
  letter-spacing:.3px;line-height:1.4;font-variant-numeric:tabular-nums
}
.bubble-meta{display:flex;align-items:flex-start;margin-top:5px}
.bubble-status{display:none}
#bubble-detail{
  position:relative;flex:1;min-width:0;margin:0;padding:0;color:#cbd5e1;
  font-size:12px;line-height:1.45;display:-webkit-box;overflow:hidden;
  overflow-wrap:anywhere;-webkit-box-orient:vertical;-webkit-line-clamp:2
}
#background-group{display:flex;flex-direction:column;min-height:0;gap:5px}
#background-group.is-collapsed{padding-bottom:14px}
#background-bubbles{
  display:flex;min-height:0;overflow-x:hidden;overflow-y:auto;flex-direction:column;gap:5px;
  scrollbar-width:thin;scrollbar-color:rgb(148 163 184 / 38%) transparent;overscroll-behavior:contain;pointer-events:auto
}
#background-bubbles:empty{display:none}
.activity-bubble header{display:grid;grid-template-columns:7px minmax(0,1fr) auto;align-items:center;gap:8px}
.bubble-dot{width:6px;height:6px;border-radius:50%;background:#38bdf8}
.background-bubble,.background-summary{
  width:300px;min-height:31px;cursor:pointer;padding:6px 11px;border-radius:8px;
  --bubble-outline:rgb(129 140 248 / 38%);background:rgb(13 18 30 / 85%)
}
.background-bubble header{grid-template-columns:6px minmax(0,1fr) auto 7px;gap:8px}
.background-bubble:hover,.background-summary:hover{background:rgb(19 27 44 / 92%);--bubble-outline:#818cf8}
.background-bubble[aria-expanded=true]{--bubble-outline:#818cf8}
.background-bubble strong,.background-summary strong{overflow:hidden;font-size:11.5px;font-weight:500;color:#e2e8f0;text-overflow:ellipsis;white-space:nowrap}
.background-bubble time{color:#94a3b8;font-family:Consolas,monospace;font-size:10.5px;font-variant-numeric:tabular-nums}
.background-bubble p{display:none;margin:4px 0 0 14px;color:#94a3b8;font-size:11px}
.background-bubble[aria-expanded=true] strong{white-space:normal;overflow-wrap:anywhere}
.background-bubble[aria-expanded=true] p:not([hidden]){display:block;white-space:pre-wrap}
.bubble-chevron{width:5px;height:5px;border-right:1.2px solid #94a3b8;border-bottom:1.2px solid #94a3b8;transform:translateY(-2px) rotate(45deg);transition:transform .14s ease}
.background-bubble[aria-expanded=true] .bubble-chevron,.background-summary[aria-expanded=true] .bubble-chevron{transform:translateY(1px) rotate(225deg)}
.background-summary header{grid-template-columns:15px minmax(0,1fr) 7px;gap:8px}
.group-heading{display:flex;align-items:center;gap:7px}
#background-count{color:#38bdf8;font-family:Consolas,monospace;font-size:10.5px;font-weight:700}
.stack-icon{position:relative;width:15px;height:15px;color:#818cf8}
.stack-icon:before,.stack-icon:after{content:"";position:absolute;width:10px;height:8px;border:1px solid currentColor;border-radius:2px}
.stack-icon:before{left:3px;top:1px;opacity:.5}
.stack-icon:after{left:0;top:5px;background:#0d121e}
.background-stack-peek{display:none}
.is-collapsed .background-stack-peek{display:block;position:absolute;height:7px;overflow:hidden;pointer-events:auto}
.background-stack-peek.stack-near{left:5px;right:5px;bottom:-8px}
.background-stack-peek.stack-far{left:10px;right:10px;bottom:-15px}
.background-stack-layer{position:absolute;display:block;left:0;right:0;bottom:0;height:31px;--bubble-outline:rgb(129 140 248 / 32%);border:1px solid var(--bubble-outline);border-radius:8px;background:rgb(13 18 30 / 85%)}
.bubble-enter{animation:bubble-enter .18s cubic-bezier(.2,.8,.2,1)}
@keyframes bubble-enter{0%{opacity:0;transform:translateX(-4px) scale(.97)}to{opacity:1;transform:translateX(0) scale(1)}}
#empty{align-self:end;width:200px;min-height:128px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:16px;border:1px solid #38bdf855;border-radius:12px;background:#0d121ee8;text-align:center}
#empty strong{font-size:16px}#empty span{color:#cbd5e1;font-size:12px}#empty small{color:#38bdf8;font-size:11px}
#state{position:absolute;left:14px;bottom:5px;padding:2px 7px;border-radius:6px;background:#0d121ecc;color:#cbd5e1;font-size:9px;pointer-events:none}
#pet-controls{position:absolute;bottom:16px;left:196px;z-index:10;display:grid;gap:3px;background:#0f1626f5;border:1px solid #334155;padding:7px;border-radius:10px}
button{color:#f1f5f9;background:#ffffff12;border:0;border-radius:6px;padding:5px 9px;cursor:pointer;font:inherit;font-size:11.5px;text-align:left}
button:hover,button:focus-visible{background:#818cf838}
.activity-bubble:focus-visible{outline:1px solid var(--bubble-accent);outline-offset:-2px}
#bubble[data-kind=tool]::after,#bubble[data-kind=info]::after{
  display:block;content:"";position:absolute;left:21px;right:14px;bottom:4px;height:2px;border-radius:2px;opacity:.7;
  background:linear-gradient(90deg,transparent,var(--bubble-accent),transparent) 0/40% 100% no-repeat;animation:shimmer 1.6s linear infinite
}
@keyframes shimmer{0%{background-position:-60% 0}to{background-position:160% 0}}
.fl #app{justify-content:flex-end}.fl #bubble-stack{left:auto;right:206px}.fl .activity-bubble{transform-origin:100% 50%}.fl #pet-controls{left:auto;right:196px}.fl #state{left:auto;right:14px}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}
`.replace(/\n+/g, "").replace(/\s{2,}/g, " ").trim();

// 2. Patch JS deterministically
let js = origJs;

function mustReplace(target, replacement, label) {
  if (!js.includes(target)) {
    throw new Error("Missing expected JS snippet for: " + label);
  }
  js = js.replace(target, replacement);
}

// Trim unused Tauri macOS theme enum & drag-drop boilerplate from class He to create generous Brotli headroom
mustReplace(
  `var Ce;(function(t){t.AppearanceBased="appearanceBased",t.Light="light",t.Dark="dark",t.MediumLight="mediumLight",t.UltraDark="ultraDark",t.Titlebar="titlebar",t.Selection="selection",t.Menu="menu",t.Popover="popover",t.Sidebar="sidebar",t.HeaderView="headerView",t.Sheet="sheet",t.WindowBackground="windowBackground",t.HudWindow="hudWindow",t.FullScreenUI="fullScreenUI",t.Tooltip="tooltip",t.ContentBackground="contentBackground",t.UnderWindowBackground="underWindowBackground",t.UnderPageBackground="underPageBackground",t.Mica="mica",t.Blur="blur",t.Acrylic="acrylic",t.Tabbed="tabbed",t.TabbedDark="tabbedDark",t.TabbedLight="tabbedLight"})(Ce||(Ce={}));`,
  ``,
  "trim unused macOS theme enum"
);

mustReplace(
  `async onDragDropEvent(e){const n=await this.listen(f.DRAG_ENTER,a=>{e({...a,payload:{type:"enter",paths:a.payload.paths,position:new k(a.payload.position)}})}),i=await this.listen(f.DRAG_OVER,a=>{e({...a,payload:{type:"over",position:new k(a.payload.position)}})}),o=await this.listen(f.DRAG_DROP,a=>{e({...a,payload:{type:"drop",paths:a.payload.paths,position:new k(a.payload.position)}})}),s=await this.listen(f.DRAG_LEAVE,a=>{e({...a,payload:{type:"leave"}})});return()=>{n(),o(),i(),s()}}`,
  ``,
  "trim unused onDragDropEvent"
);

mustReplace(
  `async setResizable(e){return r("plugin:window|set_resizable",{label:this.label,value:e})}async setEnabled(e){return r("plugin:window|set_enabled",{label:this.label,value:e})}async isEnabled(){return r("plugin:window|is_enabled",{label:this.label})}async setMaximizable(e){return r("plugin:window|set_maximizable",{label:this.label,value:e})}async setMinimizable(e){return r("plugin:window|set_minimizable",{label:this.label,value:e})}async setClosable(e){return r("plugin:window|set_closable",{label:this.label,value:e})}async setTitle(e){return r("plugin:window|set_title",{label:this.label,value:e})}async maximize(){return r("plugin:window|maximize",{label:this.label})}async unmaximize(){return r("plugin:window|unmaximize",{label:this.label})}async toggleMaximize(){return r("plugin:window|toggle_maximize",{label:this.label})}async minimize(){return r("plugin:window|minimize",{label:this.label})}async unminimize(){return r("plugin:window|unminimize",{label:this.label})}async show(){return r("plugin:window|show",{label:this.label})}async hide(){return r("plugin:window|hide",{label:this.label})}async close(){return r("plugin:window|close",{label:this.label})}async destroy(){return r("plugin:window|destroy",{label:this.label})}async setDecorations(e){return r("plugin:window|set_decorations",{label:this.label,value:e})}async setShadow(e){return r("plugin:window|set_shadow",{label:this.label,value:e})}async setEffects(e){return r("plugin:window|set_effects",{label:this.label,value:e})}async clearEffects(){return r("plugin:window|set_effects",{label:this.label,value:null})}async setAlwaysOnTop(e){return r("plugin:window|set_always_on_top",{label:this.label,value:e})}async setAlwaysOnBottom(e){return r("plugin:window|set_always_on_bottom",{label:this.label,value:e})}async setContentProtected(e){return r("plugin:window|set_content_protected",{label:this.label,value:e})}async setSize(e){return r("plugin:window|set_size",{label:this.label,value:e instanceof R?e:new R(e)})}async setMinSize(e){return r("plugin:window|set_min_size",{label:this.label,value:e instanceof R?e:e?new R(e):null})}async setMaxSize(e){return r("plugin:window|set_max_size",{label:this.label,value:e instanceof R?e:e?new R(e):null})}async setSizeConstraints(e){function n(i){return i?{Logical:i}:null}return r("plugin:window|set_size_constraints",{label:this.label,value:{minWidth:n(e?.minWidth),minHeight:n(e?.minHeight),maxWidth:n(e?.maxWidth),maxHeight:n(e?.maxHeight)}})}`,
  ``,
  "trim unused Window methods block 1"
);

mustReplace(
  `async setFullscreen(e){return r("plugin:window|set_fullscreen",{label:this.label,value:e})}async setSimpleFullscreen(e){return r("plugin:window|set_simple_fullscreen",{label:this.label,value:e})}async setFocus(){return r("plugin:window|set_focus",{label:this.label})}async setFocusable(e){return r("plugin:window|set_focusable",{label:this.label,value:e})}async setIcon(e){return r("plugin:window|set_icon",{label:this.label,value:te(e)})}async setSkipTaskbar(e){return r("plugin:window|set_skip_taskbar",{label:this.label,value:e})}async setCursorGrab(e){return r("plugin:window|set_cursor_grab",{label:this.label,value:e})}async setCursorVisible(e){return r("plugin:window|set_cursor_visible",{label:this.label,value:e})}async setCursorIcon(e){return r("plugin:window|set_cursor_icon",{label:this.label,value:e})}async setBackgroundColor(e){return r("plugin:window|set_background_color",{color:e})}async setCursorPosition(e){return r("plugin:window|set_cursor_position",{label:this.label,value:e instanceof J?e:new J(e)})}async setIgnoreCursorEvents(e){return r("plugin:window|set_ignore_cursor_events",{label:this.label,value:e})}async startDragging(){return r("plugin:window|start_dragging",{label:this.label})}async startResizeDragging(e){return r("plugin:window|start_resize_dragging",{label:this.label,value:e})}async setBadgeCount(e){return r("plugin:window|set_badge_count",{label:this.label,value:e})}async setBadgeLabel(e){return r("plugin:window|set_badge_label",{label:this.label,value:e})}async setOverlayIcon(e){return r("plugin:window|set_overlay_icon",{label:this.label,value:e?te(e):void 0})}async setProgressBar(e){return r("plugin:window|set_progress_bar",{label:this.label,value:e})}async setVisibleOnAllWorkspaces(e){return r("plugin:window|set_visible_on_all_workspaces",{label:this.label,value:e})}async setTitleBarStyle(e){return r("plugin:window|set_title_bar_style",{label:this.label,value:e})}async setTheme(e){return r("plugin:window|set_theme",{label:this.label,value:e})}`,
  ``,
  "trim unused Window methods block 2"
);

// Cut [start, end) between two exact markers; throws if either marker is missing.
function mustCut(start, end, replacement, label) {
  const i = js.indexOf(start), j = i < 0 ? -1 : js.indexOf(end, i + 1);
  if (i < 0 || j < 0) throw new Error("Missing expected JS markers for: " + label);
  js = js.slice(0, i) + replacement + js.slice(j);
}

// Budget reclaim (~1.35 KB Brotli): the renderer only uses the current window's
// outerPosition / setPosition / onMoved, so drop the rest of the Tauri JS API surface.
mustCut(`function tt(`, `const y=`, ``, "trim private-field helpers tt/nt/Y");
mustCut(`class rt{`, `var f;`, ``, "trim unused Resource base class");
mustCut(`class R{`, `class Ge{`, ``, "trim unused Size wrapper");
mustCut(`let lt=class Z extends rt{`, `function _e(){`, ``, "trim unused Image class & enums");
mustCut(`async function he(){`, `const be=`, ``, "trim unused getAllWindows");
mustCut(`async function ot(t,e,n){`, `class Fe{`, ``, "trim unused once/emit/emitTo");
mustCut(`class He{`, `var Ae;`,
  `class He{constructor(e){this.label=e,this.listeners=Object.create(null)}async listen(e,n){return this._handleTauriEvent(e,n)?()=>{const i=this.listeners[e];i.splice(i.indexOf(n),1)}:W(e,n,{target:{kind:"Window",label:this.label}})}_handleTauriEvent(e,n){return be.includes(e)?(e in this.listeners?this.listeners[e].push(n):this.listeners[e]=[n],!0):!1}async outerPosition(){return r("plugin:window|outer_position",{label:this.label}).then(e=>new k(e))}async setPosition(e){return r("plugin:window|set_position",{label:this.label,value:e instanceof J?e:new J(e)})}async onMoved(e){return this.listen(f.WINDOW_MOVED,n=>{n.payload=new k(n.payload),e(n)})}}`,
  "slim Window class to the methods the renderer uses");
mustCut(`var Ae;`, `async function ct(){`, ``, "trim unused window enums");

// (a) Remove speech-tail hit rect under #bubble
mustReplace(
  `if(c.push(de),d.id==="bubble"){const V=(L.left+L.right)/2,et=ne({left:V-7,right:V+7,top:L.bottom,bottom:L.bottom+8},window.devicePixelRatio);c.push(et)}`,
  `c.push(de)`,
  "remove speech-tail hit region"
);

// (b) Side-by-side horizontal strip window height calculation (flat 224px strip unless many background cards expand)
mustReplace(
  `await r("resize_activity_window",{height:Math.ceil(w+T+$+z),minimumHeight:Math.ceil(w+T+$+I+O+L+Math.min(80,M))})`,
  `await r("resize_activity_window",{height:Math.max(224,Math.ceil(w+T+$+z+10)),minimumHeight:Math.max(224,Math.ceil(w+T+$+I+O+L+Math.min(80,M)+10))})`,
  "side-by-side resize_activity_window"
);

// (c) Show live MM:SS timer OR status tag (DONE / ERR / RETRY / WAIT / REVIEW) in top-right #bubble-elapsed
mustReplace(
  `function Be(){Te(Lt,D);for(const[t,e]of H.entries()){const n=ve.querySelector(\`[data-index="\${t}"] time\`);n&&Te(n,e)}}`,
  `function Be(){if(D){const n=D.startedAt,i=!!(n&&D.expiresAt===null);if(i){Lt.hidden=!1;Lt.textContent=Ct(n)}else{const tg={completed:"DONE",success:"DONE",error:"ERR",approval:"WAIT",retry:"RETRY",review:"REVIEW"}[m.dataset.kind]??"";Lt.hidden=!tg;Lt.textContent=tg}}else{Lt.hidden=!0}for(const[t,e]of H.entries()){const n=ve.querySelector(\`[data-index="\${t}"] time\`);n&&Te(n,e)}}`,
  "top-right timer/tag badge"
);

// (d) Detect review kind & provide clean fallback detail line in renderBubble ue(t)
const targetRenderBubble =
  'Dt.textContent=t.title,re.textContent=t.detail??"",re.hidden=!t.detail,m.dataset.kind=t.kind;' +
  'const i={completed:"\u5df2\u5b8c\u6210",success:"\u5df2\u5b8c\u6210",error:"\u6267\u884c\u51fa\u9519",approval:"\u7b49\u5f85\u786e\u8ba4",retry:"\u6b63\u5728\u91cd\u8bd5"};' +
  'Et.textContent=i[t.kind]??"\u8fdb\u884c\u4e2d"';

const replRenderBubble =
  'const k2=(t.kind==="info"&&(S?.state.animation==="review"||/\u5ba1\u67e5|\u4e0a\u4e0b\u6587|review/i.test(t.title)))?"review":t.kind,' +
  'fb={completed:"\u4efb\u52a1\u6267\u884c\u5b8c\u6bd5 \u00b7 \u70b9\u51fb\u8fd4\u56de OMP \u7ec8\u7aef",success:"\u64cd\u4f5c\u5df2\u5b8c\u6210",error:"\u5de5\u5177\u8fd4\u56de\u9519\u8bef \u00b7 \u8bf7\u68c0\u67e5\u8f93\u51fa",approval:"\u8bf7\u6c42\u6267\u884c\u64cd\u4f5c \u00b7 \u7b49\u5f85\u7ec8\u7aef\u786e\u8ba4",retry:"\u8fde\u63a5\u77ed\u6682\u6ce2\u52a8 \u00b7 \u6b63\u5728\u81ea\u52a8\u91cd\u8bd5"}[k2]??"";' +
  'Dt.textContent=t.title;const dt2=t.detail||fb;re.textContent=dt2;re.hidden=!dt2;m.dataset.kind=k2';

mustReplace(targetRenderBubble, replRenderBubble, "renderBubble kind & detail");

// (e) Allow manual play (right-click "挥手" / /pet play waving) without 240px gaze override, and close menu on click
mustReplace(
  `{state:"running-right",row:1,frames:8,frameDurationsMs:[120,120,120,120,120,120,120,220],loop:!0},{state:"running-left",row:2,frames:8,frameDurationsMs:[120,120,120,120,120,120,120,220],loop:!0}`,
  `{state:"running-right",row:1,frames:8,frameDurationsMs:[90,90,90,90,90,90,90,90],loop:!0},{state:"running-left",row:2,frames:8,frameDurationsMs:[90,90,90,90,90,90,90,90],loop:!0}`,
  "side-walk 11fps frame timing"
);

mustReplace(
  `if(t!=="idle"&&e>=o*3)return Ue("idle",e-o*3,!1);`,
  `if(t!=="idle"&&t!=="running-right"&&t!=="running-left"&&e>=o*3)return Ue("idle",e-o*3,!1);`,
  "keep running-left/right looping across 2.2-4.2s walks"
);

mustReplace(
  `const t=performance.now(),e=S?.state.animation??"idle",n=ft(e,le,v?.gesture.direction??null,t<G);n!==ae&&(ae=n,We=t);const i=!v&&["idle","running","waving"].includes(n)&&se!==null&&F.lookDirections.length>0,o=Ue(n,t-We,$e.matches);let{row:s,column:a}=o;if(i){const h=bt(F,"look",se);"frames"in h||(s=h.row,a=h.column)}`,
  `const t=performance.now(),e=S?.state.animation??"idle",n=ft(e,le,v?.gesture.direction??rm.a??null,t<G);n!==ae&&(ae=n,We=t);const gz=se!==null?se:rm.g,i=!v&&S?.state.reason!=="manual"&&rm.m!=="egg"&&["idle","running","waving"].includes(n)&&gz!==null&&F.lookDirections.length>0,o=Ue(n,t-We,$e.matches);let{row:s,column:a}=o;if(i){const h=bt(F,"look",gz);"frames"in h||(s=h.row,a=h.column)}`,
  "integrate idle roaming anim & gaze into render loop"
);

const targetMenuBtns = 'x(g,"\u6325\u624b",()=>U({action:"play",animation:"waving"}));x(g,"\u8df3\u8dc3",()=>U({action:"play",animation:"jumping"}));';
const replMenuBtns   = 'x(g,"\u6325\u624b",()=>{g.hidden=!0;rmStop(!0);return U({action:"play",animation:"waving"})});x(g,"\u8df3\u8dc3",()=>{g.hidden=!0;rmStop(!0);return U({action:"play",animation:"jumping"})});';
mustReplace(targetMenuBtns, replMenuBtns, "hide menu on wave/jump click");

mustReplace(
  `x(g,"\u5173\u95ed\u83dc\u5355",()=>{g.hidden=!0});`,
  `x(g,rm.on?"\u81ea\u4e3b\u5de1\u6e38\uff1a\u5f00":"\u81ea\u4e3b\u5de1\u6e38\uff1a\u5173",()=>{rm.on=!rm.on;localStorage.setItem("ompPetRoam",rm.on?"1":"0");const bs=g.querySelectorAll("button");bs[bs.length-2].textContent=rm.on?"\u81ea\u4e3b\u5de1\u6e38\uff1a\u5f00":"\u81ea\u4e3b\u5de1\u6e38\uff1a\u5173";g.hidden=!0;rm.on?rmSync(!0):rmStop(!0)});x(g,"\u5173\u95ed\u83dc\u5355",()=>{g.hidden=!0;rmSync(!0)});`,
  "add roam toggle & resume idle roam timer on menu close"
);

mustReplace(
  `D?.id===t.id&&ue(null)`,
  `D?.id===t.id&&(S?.state&&(S.state.bubble=null),ue(null),rmSync(!0))`,
  "start idle timer when completed bubble dismissed"
);

mustReplace(
  `async function U(t){await r("pet_control",{request:t})}`,
  `async function U(t){rmStop(!0);await r("pet_control",{request:t})}`,
  "preempt idle roam on manual control"
);

mustReplace(
  `b.addEventListener("contextmenu",t=>{t.preventDefault(),g.hidden=!g.hidden});`,
  `b.addEventListener("contextmenu",t=>{t.preventDefault(),g.hidden=!g.hidden,g.hidden?rmSync(!0):rmStop(!0)});`,
  "preempt idle roam when menu opens"
);

mustReplace(
  `document.addEventListener("keydown",t=>{t.key==="Escape"&&(g.hidden=!0)});b.addEventListener("pointerenter",()=>{le=!0,_()});b.addEventListener("pointerleave",()=>{le=!1,_()});`,
  `document.addEventListener("keydown",t=>{t.key==="Escape"&&(g.hidden=!0,rmSync(!0))});b.addEventListener("pointerenter",()=>{le=!0;rm.m!=="off"&&rm.m!=="wait"&&rmStop(!0);_()});b.addEventListener("pointerleave",()=>{le=!1;_();rmSync(!1)});`,
  "preempt idle roam on hover/escape"
);

mustReplace(
  `b.addEventListener("pointerdown",t=>{t.button!==0||t.ctrlKey||v||(t.preventDefault(),b.setPointerCapture(t.pointerId),v={id:t.pointerId,gesture:new mt(t.screenX,t.screenY),origin:ke.outerPosition(),scale:window.devicePixelRatio},v.origin.catch(ce))});`,
  `b.addEventListener("pointerdown",t=>{t.button!==0||t.ctrlKey||v||(t.preventDefault(),rmStop(!0),b.setPointerCapture(t.pointerId),v={id:t.pointerId,gesture:new mt(t.screenX,t.screenY),origin:ke.outerPosition(),scale:window.devicePixelRatio},v.origin.catch(ce))});`,
  "millisecond preemption on pointerdown drag"
);

mustReplace(
  `b.addEventListener("pointerup",t=>{const e=v;!e||e.id!==t.pointerId||(Ze(t).catch(ce),v=null,b.hasPointerCapture(t.pointerId)&&b.releasePointerCapture(t.pointerId),e.gesture.moved||Ee(),_())});for(const t of["pointercancel","lostpointercapture"])b.addEventListener(t,()=>{v=null,le=b.matches(":hover"),_()});`,
  `b.addEventListener("pointerup",t=>{const e=v;!e||e.id!==t.pointerId||(Ze(t).catch(ce),v=null,b.hasPointerCapture(t.pointerId)&&b.releasePointerCapture(t.pointerId),e.gesture.moved?setTimeout(flp,150):cpPet(),_(),rmSync(!0))});for(const t of["pointercancel","lostpointercapture"])b.addEventListener(t,()=>{v=null,le=b.matches(":hover"),_(),rmSync(!0)});`,
  "resume idle roam timer after drag end"
);

mustReplace(
  `if(!document.hidden&&!v){`,
  `if(!document.hidden&&!v&&rm.m!=="walk"){`,
  "skip cursor poll during walk"
);

mustReplace(
  `await W("pet://shown",()=>{G=performance.now()+2100,ae="",_()});document.addEventListener("visibilitychange",()=>{document.hidden?Se():_()});`,
  `await W("pet://shown",()=>{G=performance.now()+2100,ae="",rmStop(!0),_(),rmSync(!0)});document.addEventListener("visibilitychange",()=>{document.hidden?(Se(),rmStop(!1)):(_(),rmSync(!0))});`,
  "sync idle roam with shown and visibility"
);

// (f) Idle Roaming State Machine (45s idle -> side walk 2.2-4.2s -> rest 8-16s w/ 40% 2.5s gaze sweep -> 3-4 cycle egg 1.8s -> 15-35s cooldown)
const roamCode = `const rm={on:localStorage.getItem("ompPetRoam")!=="0",ms:(()=>{const n=+localStorage.getItem("ompPetIdleMs");return n>=5e3&&n<=3e5?n:45e3})(),m:"off",a:null,g:null,t:0,f:0,z:0,c:0,e:3+(Math.random()<.5?0:1),at:Date.now()};` +
`function rmCan(){return rm.on&&!document.hidden&&!$e.matches&&!v&&!le&&g.hidden&&S?.state?.animation==="idle"&&S?.state?.reason!=="manual"&&!S?.state?.bubble&&!D}` +
`function rmStop(rs){rm.t&&clearTimeout(rm.t);rm.z&&clearTimeout(rm.z);rm.f&&cancelAnimationFrame(rm.f);rm.t=rm.z=rm.f=0;const ch=rm.a!==null||rm.g!==null;rm.m="off";rm.a=rm.g=null;if(rs)rm.at=Date.now();if(ch){ae="";_()}}` +
`function rmSync(rs){if(rs)rm.at=Date.now();if(!rmCan()){rmStop(!0);return}if(rm.m!=="off")return;rm.m="wait";rm.t=setTimeout(rmWalk,Math.max(0,rm.ms-(Date.now()-rm.at)))}` +
`async function rmWalk(){if(!rmCan()){rmStop(!1);return}rm.m="walk";rm.g=null;let pos,mon;try{[pos,mon]=await Promise.all([ke.outerPosition(),r("plugin:window|current_monitor").catch(()=>null)])}catch{rmStop(!1);rmSync(!1);return}if(!rmCan()||rm.m!=="walk")return;const d=mon?.scaleFactor||devicePixelRatio||1,wa=mon?.workArea||(mon?{position:mon.position,size:mon.size}:{position:{x:(screen.availLeft||0)*d,y:(screen.availTop||0)*d},size:{width:screen.availWidth*d,height:screen.availHeight*d}}),fo=fl?(innerWidth-208)*d:0,mn=Math.round(wa.position.x+48*d-fo),mx=Math.max(mn,Math.round(wa.position.x+wa.size.width-240*d-fo));if(mx-mn<40*d){rmRest();return}const sp=(75+Math.random()*20)*d,du=2.2+Math.random()*2,ds=Math.min(420*d,Math.max(180*d,sp*du)),cx=Math.min(mx,Math.max(mn,pos.x)),rL=cx-mn,rR=mx-cx;let dr=Math.random()<.5?-1:1;if((dr<0&&rL<180*d&&rR>rL)||(dr>0&&rR<180*d&&rL>rR))dr=-dr;const tx=Math.round(Math.min(mx,Math.max(mn,cx+dr*ds))),ad=Math.abs(tx-cx);if(ad<24*d){rmRest();return}const dm=Math.max(1200,Math.min(4200,ad/sp*1e3)),sy=pos.y,t0=performance.now();let lx=Math.round(pos.x);rm.a=tx>cx?"running-right":"running-left";ae="";_();function st(nw){if(!rmCan()||rm.m!=="walk")return;const p=Math.min(1,(nw-t0)/dm),nx=Math.round(cx+(tx-cx)*p);if(nx!==lx){lx=nx;xt(new k(nx,sy)).catch(()=>{})}if(p<1)rm.f=requestAnimationFrame(st);else{rm.f=0;rm.c++;flp();rmRest()}}rm.f=requestAnimationFrame(st)}` +
`function rmRest(){if(!rmCan()){rmStop(!1);return}rm.m="rest";rm.a=rm.g=null;_();const ms=(8+Math.random()*8)*1e3;if(Math.random()<.4&&F?.lookDirections?.length){rm.z=setTimeout(()=>{if(!rmCan()||rm.m!=="rest")return;const a0=Math.random()*360,sp=(Math.random()<.5?-1:1)*(90+Math.random()*90),t0=performance.now();function gs(nw){if(!rmCan()||rm.m!=="rest")return;const p=Math.min(1,(nw-t0)/2500),ez=p<.5?2*p*p:1-Math.pow(-2*p+2,2)/2,ag=Math.round((((a0+sp*ez)%360+360)%360)/22.5)*22.5%360;if(ag!==rm.g){rm.g=ag;_()}if(p<1)rm.f=requestAnimationFrame(gs);else{rm.f=0;rm.g=null;_()}}rm.f=requestAnimationFrame(gs)},1200+Math.random()*Math.max(500,ms-4200))}rm.t=setTimeout(()=>{rm.z&&clearTimeout(rm.z);rm.f&&cancelAnimationFrame(rm.f);rm.z=rm.f=0;rm.g=null;if(!rmCan()){rmStop(!1);return}if(rm.c>=rm.e){rm.c=0;rm.e=3+(Math.random()<.5?0:1);rmEgg()}else rmCool()},ms)}` +
`function rmEgg(){if(!rmCan()){rmStop(!1);return}rm.m="egg";rm.a=Math.random()<.5?"waiting":"waving";rm.g=null;ae="";_();rm.t=setTimeout(()=>{rm.a=null;_();rmCool()},1800)}` +
`let fl=!1;async function flp(){try{const[p,mo]=await Promise.all([ke.outerPosition(),r("plugin:window|current_monitor")]);if(!mo)return;const d=mo.scaleFactor||1,w=mo.workArea||mo,o=(innerWidth-208)*d,px=p.x+(fl?o:0),n=px+506*d>w.position.x+w.size.width&&px-300*d>=w.position.x;if(n!==fl){fl=n;document.body.classList.toggle("fl",n);await xt(new k(Math.round(px-(n?o:0)),p.y))}}catch{}}` +
`function rmCool(){if(!rmCan()){rmStop(!1);return}rm.m="cool";rm.a=rm.g=null;_();rm.t=setTimeout(rmWalk,(15+Math.random()*20)*1e3)}`;

// (g) Companion layer. Extra CSS rides in the JS slot (CSS slot is nearly full):
//     light theme following the system, and a transient speech pill (#say).
//     Clicking the pet when no task is running pets it (5 quick clicks = headache);
//     a local timer nudges a break after 90 busy minutes and on late-night work.
const companionCode = `document.head.insertAdjacentHTML("beforeend","<style>` +
`#say{position:absolute;z-index:4;left:206px;top:8px;max-width:300px;padding:5px 11px;border:1px solid #fbbf24;border-radius:12px;background:#0d121ef0;color:#fde68a;font-size:12.5px;line-height:1.4;pointer-events:none}` +
`.fl #say{left:auto;right:206px}#say[hidden]{display:none}` +
`@media(prefers-color-scheme:light){` +
`.activity-bubble,.background-bubble,.background-summary,.background-stack-layer{background:rgb(255 255 255/94%)}` +
`.background-bubble:hover,.background-summary:hover{background:#f1f5f9}` +
`#bubble-title,.background-bubble strong,.background-summary strong{color:#0f172a}#bubble-detail{color:#334155}.background-bubble p{color:#475569}` +
`#pet-controls{background:#fffffff5;border-color:#cbd5e1}button{color:#0f172a;background:#0f172a0d}.stack-icon:after{background:#fff}` +
`#say{background:#fffbeb;color:#92400e}}</style>");` +
`const cpEl=document.createElement("div");cpEl.id="say";cpEl.hidden=!0;cpEl.setAttribute("role","status");document.querySelector("#app").append(cpEl);let cpTm=0;` +
`function cpSay(t){cpEl.textContent=t;cpEl.hidden=!1;cpEl.classList.remove("bubble-enter");cpEl.offsetWidth;cpEl.classList.add("bubble-enter");clearTimeout(cpTm);cpTm=setTimeout(()=>{cpEl.hidden=!0},4500)}` +
`const cpLines=["嘎？","我在呢，有事叫我","头有点痛……但还能坚持","今天也要加油鸭","嘎嘎！","摸摸头就不痛了"];let cpN=0,cpT=0;` +
`function cpPet(){if((D&&D.kind!=="completed")||H.length)return Ee();const n=Date.now();cpN=n-cpT<1500?cpN+1:1;cpT=n;if(cpN>=5){cpN=0;cpSay("头…头好痛……");U({action:"play",animation:"failed"}).catch(()=>{})}else{cpSay(cpLines[Math.random()*cpLines.length|0]);U({action:"play",animation:Math.random()<.5?"waving":"jumping"}).catch(()=>{})}}` +
`let cpBusy=0,cpLast=0,cpWarn=0,cpNight=0;setInterval(()=>{const n=Date.now(),act=!!(D&&D.expiresAt===null&&D.kind!=="completed")||H.length>0;if(!act)return;if(!cpBusy||n-cpLast>6e5)cpBusy=n;cpLast=n;const h=new Date().getHours();` +
`if(n-cpBusy>=54e5&&n-cpWarn>=18e5){cpWarn=n;cpSay("已经连续忙了 "+Math.round((n-cpBusy)/6e4)+" 分钟，起来活动一下吧");U({action:"play",animation:"waving"}).catch(()=>{})}` +
`else if(h<5&&n-cpNight>=72e5){cpNight=n;cpSay("都 "+h+" 点了，忙完这个就早点休息鸭")}},6e4);`;

mustReplace(
  `let me=!1,S=null,F=null,oe=null,ae="",We=performance.now(),le=!1,G=performance.now()+2100,v=null;`,
  `let me=!1,S=null,F=null,oe=null,ae="",We=performance.now(),le=!1,G=performance.now()+2100,v=null;` + roamCode + companionCode,
  "inject idle roaming state machine"
);

mustReplace(
  `await W("pet://state",t=>{S&&(S={...S,state:t.payload},De(t.payload,S.debugEnabled),ue(t.payload.bubble),Ve(t.payload.backgroundBubbles??[]),Ke.hidden=!A,_())});`,
  `await W("pet://state",t=>{if(!S)return;const p=t.payload,b2=p.bubble;S={...S,state:p};const act=p.animation!=="idle"||p.reason==="manual"||!!b2;if(act)rmStop(!0);De(p,S.debugEnabled);ue(b2);Ve(p.backgroundBubbles??[]);Ke.hidden=!A;_();if(!act)rmSync(!1)});`,
  "instant roam preemption on state (completion jump now comes from the OMP extension)"
);

mustReplace(
  `await W("pet://selected",t=>{je(t.payload)});`,
  `await W("pet://selected",t=>{rmStop(!0);je(t.payload).then(()=>rmSync(!0))});`,
  "reset roam on pet switch"
);

mustReplace(
  `const It=await r("get_snapshot");await je(It);St(()=>v!==null||ee);`,
  `const It=await r("get_snapshot");await je(It);rmSync(!0);flp();St(()=>v!==null||ee||rm.m==="walk");`,
  "start idle roam monitor, initial bubble side, guard resize during walk"
);

// Syntax-check JS
new vm.Script("(async()=>{\n" + js + "\n})");

const brOpts = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } };
const cssBr = zlib.brotliCompressSync(Buffer.from(newCss, "utf8"), brOpts);
const jsBr  = zlib.brotliCompressSync(Buffer.from(js, "utf8"), brOpts);

process.stdout.write(JSON.stringify({
  cssLen: cssBr.length,
  cssMax: 2316,
  jsLen: jsBr.length,
  jsMax: 9920,
  cssB64: cssBr.toString("base64"),
  jsB64: jsBr.toString("base64")
}));
'@

# Binary-safe SCP upload of UTF-8 builder + input JSON to vscode-3014 /tmp
$tmpDir = Join-Path $env:TEMP ("omp-ui-patch-" + [guid]::NewGuid().ToString("N").Substring(0, 6))
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
$localJs   = Join-Path $tmpDir "omp-build-ui.js"
$localJson = Join-Path $tmpDir "omp-build-in.json"
$payloadJson = @{ cssB64 = $cssB64; jsB64 = $jsB64 } | ConvertTo-Json -Compress
[IO.File]::WriteAllText($localJs,   $nodeBuilder, (New-Object System.Text.UTF8Encoding($false)))
[IO.File]::WriteAllText($localJson, $payloadJson, (New-Object System.Text.UTF8Encoding($false)))

& "C:\WINDOWS\System32\OpenSSH\scp.exe" -q -o BatchMode=yes $localJs $localJson "vscode-3014:/tmp/"
if ($LASTEXITCODE -ne 0) {
    Remove-Item -Recurse -Force $tmpDir -ErrorAction SilentlyContinue
    throw "Failed to SCP builder files to vscode-3014"
}
Remove-Item -Recurse -Force $tmpDir -ErrorAction SilentlyContinue

$resRaw = & "C:\WINDOWS\System32\OpenSSH\ssh.exe" -T -o BatchMode=yes vscode-3014 "node /tmp/omp-build-ui.js < /tmp/omp-build-in.json; rc=`$?; rm -f /tmp/omp-build-ui.js /tmp/omp-build-in.json; exit `$rc"
if ($LASTEXITCODE -ne 0 -or -not $resRaw) {
    throw "Remote node build failed (exit code $LASTEXITCODE)"
}

$res = $resRaw | ConvertFrom-Json
Write-Output "Brotli CSS size: $($res.cssLen) / $($res.cssMax) bytes"
Write-Output "Brotli JS  size: $($res.jsLen) / $($res.jsMax) bytes"

if ($res.cssLen -gt $res.cssMax) {
    throw "Compressed CSS ($($res.cssLen)) exceeds slot ($($res.cssMax))!"
}
if ($res.jsLen -gt $res.jsMax) {
    throw "Compressed JS ($($res.jsLen)) exceeds slot ($($res.jsMax))!"
}

# Patch PE64 binary in-memory from clean backup
$patched = [byte[]]$origBytes.Clone()

$newCssBytes = [Convert]::FromBase64String($res.cssB64)
$newJsBytes  = [Convert]::FromBase64String($res.jsB64)

[Array]::Clear($patched, 20129952, 2316)
[Array]::Copy($newCssBytes, 0, $patched, 20129952, $newCssBytes.Length)
[Array]::Copy([BitConverter]::GetBytes([uint64]$newCssBytes.Length), 0, $patched, 20142368, 8)

[Array]::Clear($patched, 20132293, 9920)
[Array]::Copy($newJsBytes, 0, $patched, 20132293, $newJsBytes.Length)
[Array]::Copy([BitConverter]::GetBytes([uint64]$newJsBytes.Length), 0, $patched, 20142400, 8)

# Patch WindowConfig width (296.0 -> 516.0) in .rdata AND min_width/max_width movabs rcx, 296.0 @ FO=3295303 in .text!
[Array]::Copy([BitConverter]::GetBytes([double]516.0), 0, $patched, 3295303,  8)
[Array]::Copy([BitConverter]::GetBytes([double]516.0), 0, $patched, 20308192, 8)
[Array]::Copy([BitConverter]::GetBytes([double]224.0), 0, $patched, 20308200, 8)

# Compute SHA256 of patched binary and deploy to content-addressed <12-hex> runtime slot!
$sha256 = [BitConverter]::ToString(([System.Security.Cryptography.SHA256]::Create()).ComputeHash($patched)).Replace("-", "").ToLowerInvariant()
$slotId = $sha256.Substring(0, 12)
$newDir = Join-Path $winBinRoot $slotId
$newExe = Join-Path $newDir "omp-pet-runtime.exe"

New-Item -ItemType Directory -Force -Path $newDir | Out-Null
Copy-Item -LiteralPath $wv2Dll -Destination (Join-Path $newDir "WebView2Loader.dll") -Force
[IO.File]::WriteAllBytes($newExe, $patched)

# Atomically switch runtime-current.txt pointer to new slot (original e8f33de1d566 remains pristine!)
$ptrPath = Join-Path $winBinRoot "runtime-current.txt"
[IO.File]::WriteAllText($ptrPath, "$slotId/omp-pet-runtime.exe`n", (New-Object System.Text.UTF8Encoding($false)))

# Restart OMP-Pet-Relay cleanly and kill any old runtime processes
Stop-ScheduledTask -TaskName "OMP-Pet-Relay" -ErrorAction SilentlyContinue
for ($w = 0; $w -lt 15; $w++) {
    if ((Get-ScheduledTask -TaskName "OMP-Pet-Relay").State -ne "Running") { break }
    Start-Sleep -Milliseconds 250
}
Get-Process -Name "omp-pet-runtime" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300
for ($w = 0; $w -lt 10; $w++) {
    if ((Get-ScheduledTask -TaskName "OMP-Pet-Relay").State -eq "Running") { break }
    Start-ScheduledTask -TaskName "OMP-Pet-Relay" -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 400
}
Start-Sleep -Milliseconds 600

Write-Output "Deployed custom runtime to: $newExe"
Write-Output "Updated runtime-current.txt -> $slotId/omp-pet-runtime.exe (factory backup preserved at e8f33de1d566)"
