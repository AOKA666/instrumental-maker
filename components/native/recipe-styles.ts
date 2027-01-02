// The site's own stylesheet, served once per page (components/PageRenderer.tsx
// and app/not-found.tsx read this export). The design's tokens and the tool
// panel come from the approved comp; the chrome, the sections and the tool's
// working states are written here in the same system.
//
// Fonts: Unbounded (display) and Public Sans (text) load from app/layout.tsx.

export const recipeStyles: string = `:root{
--background:#D6D9DC;--surface:#FAFAF8;--text:#1A1417;--accent:#7B1B2E;--secondary:#5A1122;--on-accent:#FAFAF8;
--field:#5A1122;--field-ink:#F3EFE9;--line:#B7BDC1;--meter:#DCDCD6;
--radius:20px;--radius-control:12px;
--font-display:'Unbounded',ui-sans-serif,system-ui,sans-serif;--font-body:'Public Sans',ui-sans-serif,system-ui,sans-serif;
--ease:cubic-bezier(.22,.61,.36,1);
}
html{background:var(--background);color:var(--text);font-family:var(--font-body);font-size:17px;line-height:1.62;-webkit-font-smoothing:antialiased}
:root{--pd-measure:620px;--ss-lead:67ch;--wave-mix:#C9C0B6;--wave-vocal:#7B1B2E;--wave-inst:#3E6B67;--wave-arrow:#8A7F76}
body{margin:0;text-wrap:pretty;overflow-x:hidden}
h1,h2,h3{font-family:var(--font-display);font-weight:600;letter-spacing:-.02em;line-height:1.12;text-wrap:balance;margin:0}
p{margin:0}
p,li{text-wrap:pretty}
a{color:var(--accent);text-decoration-thickness:1.5px;text-underline-offset:3px}

/* shell */
.ss-header{background:var(--field);color:var(--field-ink);padding-block:0}
.ss-header-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.ss-brand{display:inline-flex;align-items:center;gap:10px;color:var(--field-ink);text-decoration:none;font-family:var(--font-display);font-weight:600;font-size:1rem;letter-spacing:-.01em}
.ss-brand svg{width:30px;height:30px;display:block}
.ss-nav{display:flex;gap:22px;flex-wrap:wrap}
.ss-nav a{color:#E8DDE0;text-decoration:none;font-size:.9375rem;padding-block:6px}
.ss-nav a:hover{color:#fff;text-decoration:underline;text-underline-offset:4px}
.ss-nav a:focus-visible,.ss-brand:focus-visible,.ss-header-cta:focus-visible{outline:3px solid #FAFAF8;outline-offset:3px;border-radius:6px}
.ss-header-cta{margin-inline-start:auto;color:var(--field-ink);text-decoration:none;font-size:.9375rem;border-bottom:1.5px solid rgba(243,239,233,.55);padding-block:3px}
.ss-header-cta:hover{border-color:#fff;color:#fff}

/* first screen */
.ss-hero{background:var(--field);color:var(--field-ink);padding-block:10px 56px}
.ss-hero-head{display:grid;gap:14px;padding-block:26px 26px}
.ss-hero h1{color:var(--field-ink);font-size:clamp(2rem,3.6vw,3.05rem);max-width:26ch}
.ss-hero-lead{color:#E6DADD;font-size:1.0625rem;max-width:67ch;text-wrap:balance}
.hero-note{color:#E6DADD;font-size:.9375rem;max-width:var(--pd-measure);margin-top:24px}
.hero-note a{color:#F3EFE9;text-decoration-color:rgba(243,239,233,.6)}
.ss-tool{background:var(--surface);color:var(--text);border-radius:var(--radius);padding:24px;display:grid;gap:16px}
.ss-tool-body{display:grid;gap:16px}

/* drop zone */
.ss-drop{display:grid;justify-items:start;gap:10px;padding:22px;min-height:172px;align-content:center;background:#EFEEE9;border:2px dashed var(--line);border-radius:var(--radius-control);cursor:pointer;transition:border-color .2s var(--ease),background-color .2s var(--ease)}
.ss-drop:hover{border-color:var(--accent);background:#F3F1EC}
.ss-drop:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.drop-arrow{font-size:1.15rem;color:var(--accent);line-height:1}
.drop-title{font-family:var(--font-display);font-weight:500;font-size:1.05rem}
.drop-hint{color:#4A4340;font-size:.8125rem}
.file-row{display:flex;align-items:center;gap:14px;flex-wrap:wrap;background:#EFEEE9;border:2px solid var(--line);border-radius:var(--radius-control);padding:14px 16px}
.file-name{font-weight:600}
.file-meta{color:#4A4340;font-size:.8125rem}
.quiet{background:none;border:0;padding:6px 2px;min-height:24px;color:var(--accent);font:inherit;font-size:.9375rem;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.quiet:hover{color:#4C0F1E}
.quiet:focus-visible{outline:3px solid var(--accent);outline-offset:2px;border-radius:4px}

/* fields */
.ss-field{display:grid;gap:6px}
.ss-field-label{font-size:.8125rem;font-weight:600;letter-spacing:.01em}
.ss-field-control select{width:100%;min-height:46px;appearance:none;-webkit-appearance:none;border:2px solid var(--line);border-radius:var(--radius-control);background:#fff;color:var(--text);font:inherit;font-size:.9375rem;padding:0 40px 0 14px;background-image:linear-gradient(45deg,transparent 50%,#7B1B2E 50%),linear-gradient(135deg,#7B1B2E 50%,transparent 50%);background-position:calc(100% - 22px) 21px,calc(100% - 16px) 21px;background-size:6px 6px,6px 6px;background-repeat:no-repeat;cursor:pointer}
.ss-field-control select:hover{border-color:#8E979C}
.ss-field-control select:focus-visible{outline:3px solid var(--accent);outline-offset:2px}

/* buttons */
.ss-primary{display:inline-flex;align-items:center;justify-content:center;width:100%;min-height:52px;padding:0 26px;border:0;border-radius:var(--radius-control);background:var(--accent);color:var(--on-accent);font:inherit;font-weight:600;font-size:1.0625rem;cursor:pointer;transition:background-color .18s var(--ease),transform .18s var(--ease)}
.ss-primary:hover{background:#611426}
.ss-primary:active{background:#4C0F1E;transform:translateY(1px)}
.ss-primary:focus-visible{outline:3px solid #1A1417;outline-offset:3px}
.ss-primary[aria-disabled=true]{background:#9A8187;color:#fff}
.ss-primary[aria-disabled=true]:hover{background:#8E767C}
.ss-secondary{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border:2px solid var(--accent);border-radius:var(--radius-control);background:transparent;color:var(--accent);font:inherit;font-weight:600;font-size:.9375rem;cursor:pointer;transition:background-color .18s var(--ease)}
.ss-secondary:hover{background:#F1E7E8}
.ss-secondary:active{background:#E9D9DB}
.ss-secondary:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.ss-secondary:disabled{border-color:#B9A9AD;color:#B9A9AD;cursor:not-allowed}

/* result */
.part-result{display:none}
[data-state=working] .part-result,[data-state=done] .part-result{display:grid;gap:18px}
.stage{font-family:var(--font-display);font-weight:500;font-size:1rem}
.bar{height:8px;border-radius:6px;background:var(--meter);overflow:hidden}
.bar span{display:block;height:100%;background:var(--accent);border-radius:6px;width:46%}
.chips{list-style:none;display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0}
.chips li{font-size:.8125rem;color:#4A4340;background:#EFEEE9;border-radius:999px;padding:6px 12px}
.chips li.done{color:#2C2628}
.chips li.done::before{content:"✓ ";color:var(--accent);font-weight:600}
.chips li.now{background:#7B1B2E;color:#FAFAF8;font-weight:600}
.stems{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(210px,1fr))}
[data-stem]{background:#EFEEE9;border-radius:14px;padding:14px 16px;display:grid;gap:10px}
.stem-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.stem-name{font-family:var(--font-display);font-weight:500;font-size:.95rem;margin-inline-end:auto}
.tag{font-size:.6875rem;letter-spacing:.02em;color:var(--accent);border:1px solid var(--accent);border-radius:5px;padding:1px 5px}
.meter{height:8px;border-radius:4px;background:var(--meter);overflow:hidden}
.meter span{display:block;height:100%;background:var(--accent);border-radius:4px}
.share{font-size:.8125rem;color:#3A3336;font-variant-numeric:tabular-nums}
.stem-foot{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
[data-play]{width:44px;height:44px;border-radius:999px;border:2px solid var(--accent);background:#fff;color:var(--accent);font-size:.85rem;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
[data-play]:hover{background:var(--accent);color:var(--on-accent)}
[data-play]:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
[data-download]{font-size:.875rem;color:var(--accent);text-decoration:underline;text-underline-offset:3px;padding-block:6px}
[data-download]:hover{color:#4C0F1E}
.measure{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));border-top:2px solid #E7E5DF;padding-top:14px}
[data-measurement]{display:grid;gap:2px}
[data-measurement] .value{font-family:var(--font-display);font-weight:600;font-size:1.15rem;font-variant-numeric:tabular-nums}
[data-measurement] .label{font-size:.75rem;color:#4A4340}

/* visibility by moment */
.drop-file,.btn-ready{display:none}
[data-state=ready] .drop-empty,[data-state=working] .drop-empty,[data-state=done] .drop-empty{display:none}
[data-state=ready] .drop-file,[data-state=working] .drop-file,[data-state=done] .drop-file{display:flex}
[data-state=ready] .btn-idle,[data-state=working] .btn-idle,[data-state=done] .btn-idle{display:none}
[data-state=ready] .btn-ready{display:inline-flex}
[data-state=working] .btn-ready,[data-state=done] .btn-ready{display:none}
.wk-only{display:none}
[data-state=working] .wk-only{display:grid;gap:16px}
.dn-only{display:none}
[data-state=done] .dn-only{display:grid;gap:18px}

/* sections below */
.ss-section{padding-block:44px}
.ss-section + .ss-section{padding-top:0}
.ss-stack{display:grid;gap:14px}
.lede{font-size:1.0625rem;max-width:var(--pd-measure)}
.prose p{max-width:var(--pd-measure);color:#22201F}
.prose p + p{margin-top:12px}
.cards{display:grid;gap:18px}
.card{border-left:3px solid var(--accent);padding-left:14px;display:grid;gap:4px}
.card h3{font-family:var(--font-body);font-weight:600;font-size:1.0125rem;letter-spacing:0}
.card p{font-size:.9375rem;color:#383234;max-width:56ch}
.steps{display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));list-style:none;margin:0;padding:0}
.steps li{display:grid;gap:6px}
.steps .num{font-family:var(--font-display);font-weight:600;color:var(--accent);font-size:.875rem}
.steps h3{font-family:var(--font-body);font-weight:600;font-size:1.0125rem}
.steps p{font-size:.9375rem;color:#383234}
.row2{display:grid;gap:32px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr))}
figure{margin:0;display:grid;gap:8px}
figure img{width:100%;aspect-ratio:4/5;object-fit:cover;border-radius:var(--radius);display:block;background:#C9CCCE}
figcaption{font-size:.8125rem;color:#4A4340;max-width:44ch}
.closing{display:grid;gap:10px;justify-items:start}
.closing a{font-size:1.0625rem}
.ss-footer{background:#CBCFD1;color:#241F21;padding-block:36px 28px;margin-top:8px}
.foot-groups{display:grid;gap:26px;grid-template-columns:repeat(auto-fit,minmax(190px,1fr))}
.foot-groups h3{font-family:var(--font-body);font-weight:600;font-size:.8125rem;letter-spacing:.01em;color:#242022}
.foot-groups ul{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:6px}
.foot-groups a{color:#2A2528;text-decoration:none;font-size:.9375rem}
.foot-groups a:hover{text-decoration:underline;text-underline-offset:3px}
.foot-note{margin-top:28px;font-size:.75rem;color:#3E393B;max-width:67ch}
@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
@media (max-width:520px){
.ss-hero h1{font-size:clamp(1.7rem,7.4vw,2.1rem)}
.ss-tool{padding:18px}
.ss-drop{min-height:150px;padding:18px}
}
/* ---------- shared frame: one content edge, one spacing scale ---------- */
:root{--space-section:clamp(48px,6vw,76px);--muted:#4A4340;--field-raise:#6A2233;--focus:#0F5E8C;--well:#F1EEE8;--radius-stem:14px}
html{scroll-behavior:smooth}
@media (prefers-reduced-motion: reduce){html{scroll-behavior:auto}}
body{margin:0}
main{display:block}
.wrap{max-width:1200px;margin:0 auto;padding:0 24px}
img{max-width:100%}

/* ---------- chrome ---------- */
.ss-skip{position:absolute;left:12px;top:-64px;z-index:80;background:var(--surface);color:var(--text);padding:10px 16px;border-radius:var(--radius-control);font-weight:600}
.ss-skip:focus{top:10px}
.ss-header{background:var(--field);color:var(--field-ink);position:sticky;top:0;z-index:50}
.ss-header-row{max-width:1440px;margin:0 auto;display:flex;align-items:center;gap:18px;padding:12px 24px;min-height:64px;position:relative}
.ss-brand{display:inline-flex;align-items:center;gap:10px;color:var(--field-ink);text-decoration:none;font-family:var(--font-display);font-weight:600;font-size:1.0625rem;letter-spacing:-.01em}
.ss-brand-mark{display:inline-flex}
.ss-brand-name{white-space:nowrap}
.ss-header .ss-brand{color:var(--field-ink)}
.ss-nav{display:flex;align-items:center;gap:6px}
.ss-nav a{color:var(--field-ink);text-decoration:none;font-size:.9375rem;font-weight:500;padding:11px 12px;border-radius:10px;border-bottom:2px solid transparent}
.ss-nav a:hover{background:rgba(255,255,255,.09)}
.ss-nav a[aria-current="page"]{border-bottom-color:#F3EFE9;border-radius:10px 10px 0 0}
.ss-header-right{margin-left:auto;display:flex;align-items:center;gap:10px}
.ss-header-account{display:inline-flex}
.ss-header-cta{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border-radius:var(--radius-control);background:var(--surface);color:var(--field);font-weight:650;text-decoration:none;font-size:.9375rem}
.ss-header-cta:hover{background:#F0E7E4}
.ss-menu{display:none;position:relative}
.ss-menu-button{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 14px;border-radius:var(--radius-control);background:transparent;color:var(--field-ink);border:1.5px solid rgba(243,239,233,.5);font:inherit;font-size:.9375rem;cursor:pointer}
.ss-menu-button[aria-expanded="true"]{background:rgba(255,255,255,.12)}
.ss-menu-bars{display:inline-grid;gap:4px}
.ss-menu-bars span{display:block;width:16px;height:2px;background:currentColor;border-radius:2px}
.ss-menu-panel{position:absolute;right:0;top:calc(100% + 10px);width:min(78vw,280px);background:var(--surface);color:var(--text);border-radius:var(--radius);padding:12px;box-shadow:0 18px 44px rgba(26,14,17,.28)}
.ss-menu-panel ul{list-style:none;margin:0;padding:0}
.ss-menu-panel a{display:block;padding:11px 12px;border-radius:10px;color:var(--text);text-decoration:none;font-weight:550}
.ss-menu-panel a:hover{background:var(--well)}
.ss-menu-panel a[aria-current="page"]{background:var(--well);color:var(--accent)}
.ss-header-account [data-shipsite-account] > button[aria-expanded]{
  --text:#fff;--line:rgba(255,255,255,.45);--accent:rgba(255,255,255,.14)
}
.ss-header-account button[aria-expanded] > span:last-child{color:#fff;font-weight:600}
.ss-header-account button[aria-expanded]:hover{background-color:rgba(255,255,255,.08)!important}
@media(min-width:640px){
  .ss-header-row,.ss-header-row .ss-nav{flex-wrap:nowrap}
  .ss-header-row .ss-nav a{white-space:nowrap;padding-inline:9px}
}
@media(max-width:1099px){
  .ss-nav{display:none}
  .ss-menu{display:block}
}
@media(max-width:639px){
  .ss-header .ss-header-row{justify-content:center;gap:6px;padding-inline:8px}
  .ss-header-right{margin-inline:auto;max-width:100%;gap:6px;flex-wrap:wrap;justify-content:center}
  .ss-menu-button{padding-inline:8px}
}
@media(max-width:360px){
  .ss-header-account button[aria-expanded]{max-width:180px!important}
  .ss-header-account [data-shipsite-google-login]{padding-inline:8px!important}
  .ss-header-account [data-shipsite-restore-purchase]{font-size:.8rem!important}
}
@media (max-width:900px){
  .ss-header-row{gap:14px;padding:10px 18px}
  .ss-brand-name{font-size:1rem}
  .ss-header-cta{display:none}
}
@media (max-width:420px){.ss-brand-name{font-size:.9375rem;white-space:normal}}

.ss-footer{background:var(--secondary);color:#EFE9E6;margin-top:0}
.ss-footer-inner{max-width:1200px;margin:0 auto;padding:48px 24px 26px}
.ss-footer-grid{display:grid;grid-template-columns:1.5fr 1fr 1fr 1fr;gap:36px}
.ss-footer .ss-brand{color:#FFFFFF;font-size:1rem}
.ss-footer-note{margin:14px 0 0;max-width:38ch;color:#E3D7DA;font-size:.875rem;line-height:1.6}
.ss-footer-heading{font-family:var(--font-body);font-size:.8125rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#D9C6CB;margin:0 0 10px}
.ss-footer-group ul{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.ss-footer-group a{display:inline-block;padding:7px 0;color:#F2ECE9;text-decoration:none;font-size:.9375rem}
.ss-footer-columns a{color:#F2ECE9}
.ss-footer-group a:hover{text-decoration:underline;text-underline-offset:3px}
.ss-footer-small{display:flex;flex-wrap:wrap;gap:18px;align-items:center;margin-top:36px;padding-top:18px;border-top:1px solid rgba(250,250,248,.18);font-size:.8125rem;color:#DCCFD3}
.ss-footer-small a{color:#E9DFE1;text-decoration:none;padding:6px 0}
.ss-footer-small a:hover{text-decoration:underline}
@media (max-width:760px){
  .ss-footer-grid{grid-template-columns:1fr 1fr;gap:28px}
  .ss-footer-brand{grid-column:1/-1}
  .ss-footer-note{max-width:52ch}
}

/* ---------- the first screen ---------- */
.hero-inner{max-width:1000px;margin:0 auto;padding:0 22px}
.hero-head{text-align:center;margin:0 auto clamp(16px,2.4vw,24px);max-width:760px}
.hero-inner .h1{-webkit-text-wrap:balance;text-wrap:balance}
.hero-tool{max-width:960px;margin:0 auto}
.hero-note{max-width:var(--pd-measure);margin:18px auto 0;color:var(--muted);font-size:.9375rem;line-height:1.66}
.hero-note a{color:var(--accent)}
.hero-cta{display:flex;justify-content:center;margin-top:24px}
.hero-cta .st-primary{display:inline-flex;align-items:center;text-decoration:none}

/* ---------- the tool ---------- */
.st-card{background:var(--surface);border-radius:calc(var(--radius) + 8px);padding:clamp(16px,2.6vw,26px);display:grid;gap:18px;box-shadow:0 1px 0 rgba(26,20,23,.04)}
.st-inner{display:contents}
.st-input{display:grid;gap:14px}
.st-drop{position:relative;display:grid;justify-items:center;gap:6px;padding:26px 18px 20px;border-radius:var(--radius);background:var(--well);border:2px dashed #8C7F84;text-align:center;cursor:pointer;transition:background .18s var(--ease),border-color .18s var(--ease)}
.st-drop:hover{background:#E8E5DE;border-color:var(--accent)}
.st-drop:focus-within{outline:3px solid var(--focus);outline-offset:2px}
.st-drop.is-dragging{background:#EFE0E3;border-color:var(--accent);border-style:solid}
.st-drop.has-file{grid-template-columns:1fr auto;justify-items:start;align-items:center;gap:4px 14px;padding:18px 18px;text-align:left;border-style:solid;border-color:#C9BEBC;background:#F6F4EE}
.st-file-input{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.st-drop-icon{color:var(--accent);display:inline-flex;margin-bottom:2px}
.st-drop-title{font-family:var(--font-display);font-size:1.1875rem;font-weight:600;color:var(--text)}
.st-drop-hint{font-size:.8438rem;color:var(--muted);max-width:46ch}
.st-file-row{display:grid;gap:2px;min-width:0}
.st-file-name{font-weight:650;max-width:52ch;overflow-wrap:anywhere}
.st-file-meta{font-size:.8438rem;color:var(--muted);font-variant-numeric:tabular-nums}
.st-drop .st-choose{display:inline-flex;align-items:center;justify-content:center;min-height:44px;margin-top:8px;padding:0 18px;border-radius:var(--radius-control);border:2px solid var(--accent);background:var(--surface);color:var(--accent);font-weight:650;font-size:.9375rem}
.st-drop.has-file .st-choose{margin-top:0;grid-column:2;grid-row:1/span 2;align-self:center}
.st-drop:hover .st-choose{background:var(--accent);color:var(--on-accent)}
.st-row{display:flex;align-items:flex-end;gap:14px;flex-wrap:wrap}
.st-field{display:grid;gap:6px;flex:1 1 260px;min-width:0}
.st-field label,.st-field .st-label{font-size:.8438rem;font-weight:650;color:var(--muted);letter-spacing:.01em}
.st-field select{appearance:none;width:100%;min-height:48px;padding:0 44px 0 14px;border-radius:var(--radius-control);border:2px solid #7E858C;background:var(--surface) url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='9'%3E%3Cpath d='M1 1l6 6 6-6' stroke='%231A1417' stroke-width='2' fill='none' stroke-linecap='round'/%3E%3C/svg%3E") no-repeat right 16px center;color:var(--text);font:inherit;font-size:.9375rem;cursor:pointer}
.st-field select:hover{border-color:var(--text)}
.st-field select:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
.st-field select:disabled{opacity:.6;cursor:not-allowed}
.st-quiet{align-self:center;min-height:44px;padding:0 6px;background:none;border:0;color:var(--accent);font:inherit;font-size:.9375rem;font-weight:600;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.st-sample{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.st-invite{margin:0;font-size:.9063rem;color:var(--muted);max-width:60ch}
.st-invite-link{color:var(--accent);font-weight:600;text-decoration:underline;text-underline-offset:3px}
.st-primary{min-height:58px;width:auto;align-self:start;padding:0 26px;border:2px solid var(--accent);border-radius:var(--radius-control);background:var(--accent);color:var(--on-accent);font-family:var(--font-body);font-size:1.0625rem;font-weight:700;letter-spacing:.01em;cursor:pointer;transition:background .16s var(--ease),transform .12s var(--ease)}
.st-primary.is-ready:hover{background:#611325;border-color:#611325}
.st-primary:active{transform:translateY(1px)}
.st-primary:focus-visible{outline:3px solid var(--focus);outline-offset:3px}
.st-primary.is-idle{background:var(--accent);border-color:var(--accent);color:var(--on-accent);opacity:1;cursor:not-allowed}
.st-primary.is-idle:hover{background:var(--accent);border-color:var(--accent)}
.st-primary[aria-busy="true"]{cursor:progress}
.st-notice,.st-error{margin:0;font-size:.9063rem;padding:10px 12px;border-radius:var(--radius-control)}
.st-notice{background:var(--well);color:var(--muted)}
.st-error{background:#F6E2E2;color:#5A1122;font-weight:550}
.st-error-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.st-error-row .st-error{flex:1 1 auto}

.st-output:empty{display:none}
.st-working{display:grid;gap:12px;padding:18px;border-radius:var(--radius);background:var(--well)}
.st-stage{margin:0;font-weight:650;font-size:1rem}
.st-bar{height:10px;border-radius:999px;background:#D5D2CB;overflow:hidden}
.st-bar span{display:block;height:100%;background:var(--accent);border-radius:999px;transition:width .3s var(--ease)}
.st-working-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.st-eta{font-size:.875rem;color:var(--muted);font-variant-numeric:tabular-nums}
.st-wait{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 14px;min-width:0}
.st-elapsed{font-size:.875rem;color:var(--muted);font-variant-numeric:tabular-nums}
.st-secondary{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border-radius:var(--radius-control);border:2px solid #8C7F84;background:var(--surface);color:var(--text);font:inherit;font-size:.9375rem;font-weight:600;cursor:pointer}
.st-secondary:hover{border-color:var(--accent);color:var(--accent)}
.st-secondary:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
.st-chips{list-style:none;display:flex;flex-wrap:wrap;gap:6px 8px;margin:2px 0 0;padding:0}
.st-chips li{font-size:.8125rem;padding:5px 10px;border-radius:999px;background:#E2DFD8;color:#5C5658}
.st-chips li.is-done{background:#DCE7DA;color:#254B2C}
.st-chips li.is-now{background:var(--secondary);color:var(--field-ink)}

.st-result{display:grid;gap:14px}
.st-result-title{margin:0;font-size:1.125rem}
.st-lanes{display:grid;gap:12px}
.st-lane{background:var(--well);border-radius:var(--radius-stem);padding:14px 14px 12px;display:grid;gap:10px;min-width:0}
.st-lane-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
.st-lane-name{font-family:var(--font-display);font-weight:600;font-size:1.0625rem}
.st-tags{display:flex;gap:6px}
.st-tag{font-size:.75rem;font-weight:700;letter-spacing:.04em;padding:3px 8px;border-radius:6px;background:var(--surface);color:var(--muted)}
.st-wave{width:100%;height:42px;display:block}
.st-lane audio{display:none}
.st-transport{display:flex;align-items:center;gap:10px;min-width:0}
.st-play{flex:0 0 auto;width:44px;height:44px;border-radius:999px;border:2px solid var(--accent);background:var(--surface);color:var(--accent);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .16s var(--ease),color .16s var(--ease)}
.st-play:hover{background:var(--accent);color:var(--on-accent)}
.st-play:active{background:#611325;border-color:#611325;color:var(--on-accent)}
.st-play:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
.st-seek{flex:1 1 auto;min-width:0;width:100%;accent-color:var(--accent);height:24px;cursor:pointer}
.st-seek:focus-visible{outline:3px solid var(--focus);outline-offset:2px;border-radius:4px}
.st-time{flex:0 0 auto;font-size:.8125rem;color:var(--muted);font-variant-numeric:tabular-nums;min-width:82px;text-align:right}
.st-downloads{display:flex;flex-wrap:wrap;gap:8px}
.st-download{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 14px;border-radius:var(--radius-control);background:var(--surface);border:2px solid var(--accent);color:var(--accent);font-size:.875rem;font-weight:650;text-decoration:none;cursor:pointer}
.st-download:hover{background:var(--accent);color:var(--on-accent)}
.st-download:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
.st-download button,.st-download.is-working{font:inherit;font-size:.875rem;font-weight:650}
.st-download.is-working{background:var(--surface);color:var(--muted);border-color:#B9AEB0;cursor:progress}
/* Brief in-flight state while the browser prepares the file: subdued but still
   wine-accented (never disabled-looking), cleared when the timeout ends. */
.st-download.is-downloading{opacity:.62;cursor:progress}
.st-download.is-downloading:hover{background:var(--surface);color:var(--accent)}
.st-size{font-size:.75rem;font-weight:600;opacity:.75;font-variant-numeric:tabular-nums}
.st-measures{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:2px 0 0}
.st-measure{margin:0;background:var(--surface);border-radius:var(--radius-control);padding:12px 14px;display:grid;gap:2px}
.st-measure dd{margin:0;order:-1;font-family:var(--font-display);font-size:1.1875rem;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.st-measure dt{font-size:.8125rem;color:var(--muted);line-height:1.35}
.st-result-foot{display:flex;justify-content:flex-start;gap:10px}
.st-mode-hint{font-size:.875rem;line-height:1.5;color:var(--muted);margin:0}
.st-demo{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:10px 14px;border-radius:var(--radius-control);background:var(--surface);border:1px solid #E2DED8}
.st-demo-meta{display:flex;align-items:center;gap:10px;flex:1 1 200px;min-width:0}
.st-demo-play{width:36px;height:36px;flex:0 0 36px;border:0;border-radius:999px;background:var(--accent);color:var(--on-accent);display:grid;place-items:center;cursor:pointer;transition:background-color .15s var(--ease)}
.st-demo-play:hover{background:#611426}
.st-demo-play:focus-visible{outline:3px solid #1A1417;outline-offset:2px}
.st-demo-text{display:grid;gap:1px;min-width:0}
.st-demo-title{font-size:.875rem;font-weight:650;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.st-demo-time{font-size:.75rem;color:var(--muted);font-variant-numeric:tabular-nums}
.st-demo-tabs{display:inline-flex;gap:4px;padding:3px;border-radius:999px;background:var(--well);border:1px solid #DDD8D1}
.st-demo-tab{min-height:30px;padding:0 12px;border:0;border-radius:999px;background:transparent;color:var(--muted);font:inherit;font-size:.8125rem;font-weight:600;cursor:pointer;transition:background-color .15s var(--ease),color .15s var(--ease)}
.st-demo-tab:hover{color:var(--text)}
.st-demo-tab.is-active{background:var(--accent);color:var(--on-accent)}
.st-demo-tab:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.st-live-preview{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:12px 14px;border-radius:var(--radius-control);background:var(--surface);border:1px solid rgba(123,27,46,.28)}
.st-paywall-slot{display:grid;gap:10px}
.st-batch-list{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.st-batch-item{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:var(--radius-control);background:var(--well);font-size:.875rem}
.st-batch-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.st-batch-status{color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.st-batch-item.is-done .st-batch-status{color:#254B2C;font-weight:600}
.st-batch-item.is-error .st-batch-status{color:#7B1B2E;font-weight:600}
.st-more{border-top:1px solid #E2DED8;padding-top:10px}
.st-more summary{cursor:pointer;font-size:.9063rem;font-weight:600;color:var(--muted);min-height:32px;display:flex;align-items:center}
.st-more summary:hover{color:var(--text)}
.st-more p{margin:6px 0 0;font-size:.875rem;color:var(--muted);max-width:62ch}
@media (max-width:560px){
  .st-card{border-radius:var(--radius);padding:14px}
  .st-drop{padding:20px 14px 16px}
  .st-drop.has-file{grid-template-columns:1fr;justify-items:start}
  .st-drop.has-file .st-choose{grid-column:1;grid-row:auto;margin-top:8px}
  .st-measures{grid-template-columns:1fr 1fr}
  .st-measure dd{font-size:1rem}
  .st-time{min-width:74px;font-size:.7813rem}
  .st-primary{min-height:54px}
}

/* ---------- sections ---------- */
.pd-section{padding-block:var(--space-section)}
.pd-wrap{max-width:1200px;margin:0 auto;padding:0 24px}
.pd-section h2{font-size:clamp(1.5rem,2.6vw,2rem);margin:0;max-width:var(--pd-measure);text-wrap:balance}
.pd-lede{margin:12px 0 0;max-width:min(760px,68ch);color:var(--muted);font-size:1.0625rem;line-height:1.66;text-wrap:balance}
.pd-lede a{color:var(--accent)}
.pd-cards{list-style:none;margin:30px 0 0;padding:0;display:grid;gap:16px;grid-template-columns:repeat(2,minmax(0,1fr))}
.pd-cards-3{grid-template-columns:repeat(2,minmax(0,1fr))}
.pd-cards-3 .pd-card:last-child{grid-column:1/-1}
.pd-cards-3 .pd-card:last-child p{max-width:var(--pd-measure)}
.pd-cards-4{grid-template-columns:repeat(2,minmax(0,1fr))}
.pd-card{background:var(--surface);border-radius:var(--radius);padding:20px 20px 22px;display:grid;gap:6px;align-content:start}
.pd-card h3{margin:0;font-family:var(--font-body);font-size:1.0625rem;font-weight:700;letter-spacing:0;line-height:1.35;text-wrap:balance}
.pd-card p{margin:0;color:var(--muted);font-size:.9375rem;line-height:1.6;text-wrap:pretty}
.pd-card p a{color:var(--accent)}
.pd-card .pd-card-key{color:var(--text);font-weight:650}
.pd-split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:start}
.pd-split-lead{position:sticky;top:96px}
.pd-steps{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.pd-steps li{display:grid;grid-template-columns:40px minmax(0,1fr);gap:10px;padding:18px 20px;background:var(--surface);border-radius:var(--radius)}
.pd-step-num{font-family:var(--font-display);font-size:1.375rem;font-weight:600;color:var(--accent);font-variant-numeric:tabular-nums;line-height:1.2}
.pd-steps h3{margin:0 0 4px;font-family:var(--font-body);font-size:1.0625rem;font-weight:700;line-height:1.35;text-wrap:balance}
.pd-steps p{margin:0;color:var(--muted);font-size:.9375rem;line-height:1.6;text-wrap:pretty}
.pd-steps .pd-step-key{color:var(--text);font-weight:650}
.pd-steps .pd-step-detail{margin-top:12px}
.pd-band{background:var(--field);color:var(--field-ink)}
.pd-band h2{color:#FFFFFF}
.pd-band .pd-lede{color:#E6DCE0}
.pd-band .pd-lede a{color:#F6DCE1}
.pd-band .pd-card{background:var(--field-raise)}
.pd-band .pd-card h3{color:#FFFFFF}
.pd-band .pd-card p{color:#EADFE2}
.pd-band .pd-card p a{color:#F6DCE1}
.pd-band .pd-split-lead h2{color:#fff}

.pd-faq-wrap{max-width:1200px}
.pd-faq{margin-top:22px;display:grid;gap:10px;max-width:860px}
.pd-faq details{background:var(--surface);border:0;border-radius:var(--radius-control);padding:4px 18px}
.pd-faq summary{cursor:pointer;font-weight:650;font-size:1rem;padding:14px 26px 14px 0;list-style:none;position:relative}
.pd-faq summary::-webkit-details-marker{display:none}
.pd-faq summary::after{content:"";position:absolute;right:2px;top:50%;width:9px;height:9px;border-right:2px solid var(--accent);border-bottom:2px solid var(--accent);transform:translateY(-70%) rotate(45deg);transition:transform .18s var(--ease)}
.pd-faq details[open] summary::after{transform:translateY(-30%) rotate(-135deg)}
.pd-faq p{margin:0;padding:0 0 16px;color:var(--muted);max-width:var(--pd-measure);font-size:.9688rem;line-height:1.65;text-wrap:pretty}
.pd-faq p a{color:var(--accent)}

.pd-closing{background:var(--secondary);color:var(--field-ink);padding-block:clamp(44px,6vw,64px)}
.pd-closing-inner{display:flex;align-items:center;justify-content:space-between;gap:24px;flex-wrap:wrap}
.pd-closing p{margin:0;font-family:var(--font-display);font-size:clamp(1.25rem,2.4vw,1.75rem);font-weight:600;letter-spacing:-.01em;max-width:40ch;line-height:1.25;color:#fff}
/* Links inside the closing sentence sit on the dark band: the band's own
   light ink with an underline, like the other dark-band links (.pd-band). */
.pd-closing p a{color:#F6DCE1;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px}
.pd-closing p a:hover{color:#fff}
.pd-closing-link{display:inline-flex;align-items:center;min-height:52px;padding:0 26px;border:2px solid var(--field-ink);border-radius:var(--radius-control);background:transparent;color:var(--field-ink);font-weight:700;text-decoration:none;font-size:1rem}
.pd-closing-link:hover{background:rgba(243,239,233,.14)}
.pd-closing-link:focus-visible{outline:3px solid var(--field-ink);outline-offset:3px}
/* The closing link is the site's secondary treatment on a dark band: the same
   outlined shape as the other secondary controls, only on the band's own ink. */
.pd-closing-link{border-radius:var(--radius-control)}

@media (max-width:900px){
  .pd-cards,.pd-cards-3,.pd-cards-4{grid-template-columns:repeat(2,minmax(0,1fr))}
  .pd-split{grid-template-columns:1fr;gap:20px}
  .pd-split-lead{position:static}
}
@media (max-width:600px){
  .pd-cards,.pd-cards-3,.pd-cards-4{grid-template-columns:1fr}
  .pd-wrap{padding:0 18px}
  .pd-section h2{max-width:100%}
  .pd-steps li{grid-template-columns:40px minmax(0,1fr);gap:10px;padding:16px}
  .pd-closing-inner{flex-direction:column;align-items:flex-start}
  .hero-inner{padding:0 16px}
}
/* ---------- document pages: privacy, terms, refunds, cookies ---------- */
.doc-head h1{max-width:var(--pd-measure)}
.doc-head .pd-wrap{max-width:calc(var(--pd-measure) + 48px);margin-inline:auto}
.doc-lede{font-size:1.0625rem;line-height:1.65;color:#3A3336;max-width:var(--pd-measure);margin:0;text-wrap:balance}
/* The contents index leads above the reading column on every width: a short
   index beside a long document left a mostly empty column beside it, which
   read as a layout accident rather than breathing room. */
.doc-grid{display:grid;gap:clamp(18px,2.4vw,24px);grid-template-columns:minmax(0,1fr);padding-block:var(--space-section) clamp(44px,6vw,72px);max-width:calc(var(--pd-measure) + 48px);margin-inline:auto}
.doc-toc{font-size:.9375rem}
.doc-toc ol{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:8px}
.doc-toc a{display:inline-flex;align-items:center;min-height:32px;padding:4px 14px;color:#3A3336;text-decoration:none;border:1px solid #DDD9D2;border-radius:999px;line-height:1.35}
.doc-toc a:hover{color:var(--accent);border-color:var(--accent)}
.doc-toc a[aria-current="page"],.doc-toc a[aria-current="true"]{color:var(--accent);border-color:var(--accent);font-weight:600}
.doc-body{display:grid;gap:clamp(20px,2.6vw,28px);grid-template-columns:minmax(0,1fr);min-width:0;max-width:var(--pd-measure)}
.doc-body h2{font-size:clamp(1.3rem,1.9vw,1.55rem);line-height:1.25;margin:0 0 10px;text-wrap:balance}
.doc-body p{line-height:1.7;color:#2E2A2C;margin:0;max-width:var(--pd-measure);text-wrap:pretty}
.doc-body p + p{margin-top:12px}
.doc-list{margin:0;padding-left:22px;display:grid;gap:8px;line-height:1.6;max-width:var(--pd-measure)}
.doc-list:not(.doc-list-numbered){list-style:disc}
.doc-list-numbered{list-style:decimal}
/* A rule of titled items reads as one wall; each item gets its own panel with
   its heading on its own line, so a scanning visitor picks an item at a glance. */
.doc-defs{display:grid;gap:12px;grid-template-columns:1fr;max-width:var(--pd-measure);margin:12px 0 0}
.doc-def{background:var(--surface);border-radius:var(--radius);padding:14px 18px}
.doc-def h3{margin:0;font-family:var(--font-body);font-size:1rem;line-height:1.35}
.doc-def p{margin:6px 0 0;color:#3A3336;font-size:.9375rem;line-height:1.6}
.doc-def p a{color:var(--accent)}
.doc-figure img{width:100%;height:auto;max-height:320px;object-fit:cover;border-radius:var(--radius);display:block;background:#C9CCCE}
.doc-tool-link{display:inline-flex;align-items:center;min-height:44px;color:var(--accent);font-weight:600;text-underline-offset:3px}
.doc-table-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
.doc-table{width:100%;border-collapse:collapse;font-size:.9375rem;line-height:1.5;min-width:520px}
.doc-table caption{caption-side:top;text-align:left;font-weight:600;padding-bottom:8px}
.doc-table th,.doc-table td{text-align:left;padding:10px 12px;border-bottom:1px solid #E2DED7;vertical-align:top}
.doc-table thead th{background:#EFEEE9;font-weight:600}
@media(max-width:600px){.doc-table th:last-child,.doc-table td:last-child{min-width:170px}}
.doc-table tbody th{font-weight:600}
.doc-checked{font-size:.8125rem;color:#4A4340;margin:10px 0 0}

/* ---------- pricing ---------- */
.pricing-head{text-align:center}
.pricing-head h1{max-width:var(--pd-measure);margin:0 auto}
.pricing-lede{max-width:var(--pd-measure);margin:0 auto;color:#3A3336;font-size:1.0625rem;line-height:1.62}
.pricing-plans{padding-block:0 var(--space-section)}
.pricing-head:has(+ .pricing-plans){padding-block:clamp(24px,3vw,40px) 18px}
.pricing-head .pd-wrap h1{max-width:none}
.pricing-lede{text-wrap:balance}
.checkout-signin-note{text-align:center;font-size:.875rem;line-height:1.5;margin:0 auto 14px}
.plan-switch-wrap,.plan-panels{grid-template-columns:minmax(0,1fr)}
.plan-panels{margin-top:10px}
.plan-switch-note{text-align:center}
.plan-switch-wrap{display:grid;gap:8px;justify-items:center;margin-bottom:clamp(20px,3vw,30px)}
.plan-switch{display:inline-flex;gap:4px;padding:4px;background:#EFEEE9;border:2px solid #D9D5CE;border-radius:999px}
.plan-switch-btn{min-height:44px;padding:0 22px;border:0;border-radius:999px;background:transparent;color:#3A3336;font:inherit;font-weight:600;font-size:.9375rem;cursor:pointer;transition:background-color .18s var(--ease),color .18s var(--ease)}
.plan-switch-btn:hover{background:#E5E2DB;color:#241F21}
.plan-switch-btn[data-on="true"]{background:var(--accent);color:var(--on-accent)}
.plan-switch-btn[data-on="true"]:hover{background:#611426;color:var(--on-accent)}
.plan-switch-btn:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.plan-switch-note{font-size:.875rem;color:#4A4340;margin:0}
.plan-panels{display:grid;width:100%}
.plan-panel[data-period]{display:none}
.plan-panels[data-period="monthly"] > .plan-panel[data-period="monthly"],
.plan-panels[data-period="yearly"] > .plan-panel[data-period="yearly"]{display:block}
.plan-grid{display:grid;gap:20px;grid-template-columns:minmax(0,1fr);align-items:stretch}
@media(min-width:760px){.plan-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
.plan-grid{max-width:960px;margin-inline:auto}
.plan-grid-free{grid-template-columns:minmax(0,1fr);max-width:470px}
.plan-card{display:flex;flex-direction:column;gap:12px;background:var(--surface);border:2px solid #E2DED7;border-radius:var(--radius);padding:26px 24px 24px}
.plan-card[data-featured="true"]{border-color:var(--accent)}
.plan-name{font-family:var(--font-body);font-size:.9375rem;font-weight:700;letter-spacing:.01em;margin:0}
.plan-price{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;margin:0}
.plan-amount{font-family:var(--font-display);font-weight:600;font-size:clamp(2.1rem,3vw,2.6rem);line-height:1;font-variant-numeric:tabular-nums}
.plan-per{font-size:.9375rem;color:#4A4340}
.plan-was{font-size:.9375rem;color:#6B625F}
.plan-saving{align-self:flex-start;display:block;padding:8px 12px;border-radius:10px;background:#F1E1E4;color:var(--accent);font-size:.8125rem;line-height:1.3}
.plan-terms{font-size:.875rem;color:#4A4340;margin:0;line-height:1.45}
.plan-feats{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:8px;font-size:.9375rem;line-height:1.45}
.plan-feats li{position:relative;padding-left:22px}
.plan-feats li::before{content:"\u2713";position:absolute;left:0;top:0;color:var(--accent);font-weight:700}
.plan-cta{margin-top:auto;display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 20px;border:2px solid var(--accent);border-radius:var(--radius-control);background:var(--accent);color:var(--on-accent);font-weight:600;font-size:1rem;text-decoration:none;text-align:center}
.plan-cta:hover{background:#611426;border-color:#611426}
.plan-cta:active{background:#4C0F1E;border-color:#4C0F1E}
.plan-cta:focus-visible{outline:3px solid #1A1417;outline-offset:3px}
/* The Free plan's button is the site's secondary treatment (outlined), so the
   paid plan's button is the only solid accent one in the pricing cards. */
.plan-cta-free{background:transparent;border-color:var(--accent);color:var(--accent)}
.plan-cta-free:hover{background:#F1E7E8;color:var(--accent)}
.plan-cta-free:active{background:#E9D9DB;color:var(--accent)}
/* The free plan's call to action is the site's one secondary treatment: the same
   outlined shape as the other secondary controls, never a fourth look. */
.plan-cta-free{border-color:var(--accent);background:transparent;color:var(--accent)}
/* The Maker entry offer under the plan cards: the site's filled primary
   button treatment, full width of the plans area, in both billing views. */
.entry-offer{margin:24px 0 0;display:grid;gap:6px;justify-items:center;text-align:center}
.entry-offer-cta{display:flex;align-items:center;justify-content:center;width:100%;min-height:52px;padding:12px 20px;border:2px solid var(--accent);border-radius:var(--radius-control);background:var(--accent);color:var(--on-accent);font:inherit;font-weight:700;font-size:1.0625rem;line-height:1.35;text-decoration:none;text-align:center}
.entry-offer-cta:hover{background:#611426;border-color:#611426}
.entry-offer-cta:active{background:#4C0F1E;border-color:#4C0F1E}
.entry-offer-cta:focus-visible{outline:3px solid #1A1417;outline-offset:3px}
.entry-offer-terms{margin:0;font-size:.875rem;color:#3A3336}
.entry-offer-note{margin:0;font-size:.875rem;color:#4A4340}
.pricing-footnote{margin:20px auto 0;font-size:.9375rem;color:#3A3336;max-width:var(--pd-measure);line-height:1.6}
.pricing-manage{margin:18px auto 0;font-size:.9375rem;color:#3A3336;max-width:var(--pd-measure);line-height:1.6;text-align:center}
.pricing-manage a{color:var(--accent);font-weight:600;text-decoration:underline;text-underline-offset:2px}
.pricing-manage a:hover{color:#611426}
.pricing-manage a:focus-visible{outline:3px solid #1A1417;outline-offset:3px;border-radius:4px}
.pricing-list{list-style:none;margin:0;padding:0;display:grid;gap:14px;max-width:var(--pd-measure);line-height:1.6}

/* ---------- about ---------- */
.about-head-text h1{max-width:var(--pd-measure)}
.about-lede{font-size:1.0625rem;line-height:1.66;color:#3A3336;max-width:var(--pd-measure);margin:0}
.about-figure{max-width:640px;margin:0}
.about-figure img{width:100%;height:auto;aspect-ratio:16/7;object-fit:cover;border-radius:var(--radius);display:block;background:#C9CCCE}
.about-body{display:grid;grid-template-columns:minmax(0,1fr);gap:clamp(26px,3.4vw,38px);padding-block:var(--space-section) clamp(44px,6vw,72px)}
@media(min-width:980px){.about-body{grid-template-columns:minmax(0,var(--pd-measure)) minmax(0,1fr);column-gap:clamp(40px,6vw,72px)}}
.about-section h2{font-size:clamp(1.3rem,1.9vw,1.55rem);line-height:1.25;margin:0 0 10px;text-wrap:balance}
.about-section p{line-height:1.7;color:#2E2A2C;max-width:var(--pd-measure);margin:0}
.about-list{list-style:none;margin:12px 0 0;padding:0;display:grid;gap:12px;max-width:var(--pd-measure)}
.about-list li,.about-list > div{line-height:1.6;padding-left:22px;position:relative}
.about-list li::before,.about-list > div::before{content:"\u2014";position:absolute;left:0;color:var(--accent)}
.about-list dt{font-weight:650;color:var(--text)}
.about-list dd{margin:4px 0 0;color:#2E2A2C}

/* ---------- contact ---------- */
.contact-lede{font-size:1.0625rem;line-height:1.66;color:#3A3336;max-width:var(--pd-measure);margin:0}
.contact-body{padding-block:var(--space-section) clamp(40px,6vw,64px)}
.contact-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:clamp(24px,4vw,44px);align-items:start}
@media(min-width:960px){.contact-grid{grid-template-columns:minmax(0,1fr) minmax(340px,500px)}}
.contact-card{background:var(--surface);border:2px solid #E2DED7;border-radius:var(--radius);padding:clamp(20px,3vw,30px)}
.contact-card h2{font-size:1.32rem;line-height:1.25;margin:0 0 16px}
.contact-form{display:grid;gap:16px;max-width:640px}
.contact-field{display:grid;gap:6px;font-size:.9375rem;font-weight:600}
.contact-field input,.contact-field textarea{width:100%;min-height:48px;border:2px solid var(--line);border-radius:10px;background:#fff;color:var(--text);font:inherit;font-size:1rem;font-weight:400;padding:12px 14px}
.contact-field textarea{min-height:170px;resize:vertical;line-height:1.55}
.contact-field input:hover,.contact-field textarea:hover{border-color:#8E979C}
.contact-field input:focus-visible,.contact-field textarea:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.contact-submit{min-height:50px;padding:0 24px;border:2px solid var(--accent);border-radius:var(--radius-control);background:var(--accent);color:var(--on-accent);font:inherit;font-weight:600;font-size:1rem;cursor:pointer}
.contact-submit:hover{background:#611426;border-color:#611426}
.contact-submit:active{background:#4C0F1E;border-color:#4C0F1E}
.contact-submit:focus-visible{outline:3px solid #1A1417;outline-offset:3px}
.contact-submit[aria-busy="true"]{background:#9A8187;border-color:#9A8187;cursor:progress}
.contact-status{font-size:.9375rem;margin:0;min-height:22px;line-height:1.5}
.contact-status[data-state="sent"]{color:#1D5433}
.contact-status[data-state="error"]{color:#8E1B2C}
.contact-figure img{width:100%;max-width:640px;height:auto;aspect-ratio:4/3;object-fit:cover;border-radius:var(--radius);display:block;background:#C9CCCE}
/* One explicit minmax(0,1fr) track: without it the implicit auto track sizes
   to the intrinsic width of the .doc-defs grid item, which still computes the
   desktop two-column fit and overflows the phone container (min-width:0). */
.contact-what{display:grid;gap:8px;margin-top:18px;grid-template-columns:minmax(0,1fr)}
.contact-what h2{font-size:1.15rem;margin:0;text-wrap:balance}
.contact-what p{line-height:1.65;color:#2E2A2C;max-width:var(--pd-measure);margin:0;text-wrap:pretty}
.contact-what ul{list-style:none;margin:4px 0 0;padding:0;display:grid;gap:10px;font-size:.9375rem;line-height:1.55;max-width:var(--pd-measure);text-wrap:pretty}

/* ---------- account ---------- */
.account-lede{font-size:1.0625rem;line-height:1.66;color:#3A3336;max-width:var(--pd-measure);margin:0;text-wrap:balance}

/* One head for the inner pages: the tool pages (.hero), pricing, the
   documents, about, contact and account open on the same band — one
   background, one head rhythm, one h1 scale. The per-page classes above keep
   only what is theirs: alignment and the h1 measure. */
.hero,.hero-tight,.pricing-head,.doc-head,.about-head,.contact-head,.account-head{background:var(--background);padding:clamp(26px,4vw,44px) 0 var(--space-section)}
.hero-head h1,.doc-head h1,.about-head-text h1,.contact-head h1,.account-head h1{font-size:clamp(1.95rem,3.7vw,2.8rem);line-height:1.12;margin:0 0 12px;text-wrap:balance}
/* .pricing-head is text-align:center, so its h1 keeps the auto margins the
   rule at .pricing-head h1 sets — a fixed margin here would pin the centred
   block to the container's left edge. */
.pricing-head h1{font-size:clamp(1.95rem,3.7vw,2.8rem);line-height:1.12;margin:0 auto 12px;text-wrap:balance}
.account-body{padding-block:var(--space-section) clamp(40px,6vw,64px)}
.account-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:clamp(24px,4vw,44px);align-items:start}
@media(min-width:960px){.account-grid{grid-template-columns:minmax(0,.85fr) minmax(0,1.15fr)}}
.account-panel{background:var(--surface);border:2px solid #E2DED7;border-radius:var(--radius);padding:22px 24px;align-self:start}
.account-copy{display:grid;gap:clamp(20px,2.6vw,28px);max-width:var(--pd-measure)}
.account-copy h2{font-size:1.32rem;line-height:1.25;margin:0 0 8px;text-wrap:balance}
.account-copy p{line-height:1.7;color:#2E2A2C;margin:0;text-wrap:pretty}
.account-list{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:10px;line-height:1.6}
.account-list li{background:var(--surface);border-radius:var(--radius-control);padding:14px 18px;display:grid;gap:8px;align-content:start}
.account-list strong{display:block}
.account-list .account-key{color:#2E2A2C}
.account-list .account-detail{color:var(--muted);font-size:.9375rem;margin-top:12px}
.account-summary{background:var(--surface);border-radius:var(--radius-control);padding:16px 18px;display:grid;gap:14px}
.account-kv{margin:0;display:grid;gap:10px}
.account-kv dt{font-size:.8125rem;color:var(--muted);font-weight:600}
.account-kv dd{margin:2px 0 0;font-weight:600;color:var(--text)}
.account-orders h3{font-family:var(--font-body);font-size:.9375rem;font-weight:650;margin:0 0 8px}
.account-orders ul{list-style:none;margin:0;padding:0;display:grid;gap:6px;font-size:.875rem;color:#2E2A2C}

@media (max-width:560px){
.doc-table{min-width:0}
.doc-table th,.doc-table td{padding:8px;font-size:.875rem}
.plan-switch-btn{padding:0 16px;font-size:.875rem}
.plan-card{padding:22px 18px}
}

/* The plans page's checkout notes: what a press came back with, and the plan a
   returning visitor left. One card per note, in the page's own palette. */
.checkout-notes{display:grid;gap:12px;margin:0 0 clamp(18px,2.4vw,26px)}
.checkout-note{display:grid;gap:8px;padding:14px 16px;border:1px solid #D9D5CE;border-left:4px solid var(--accent);border-radius:var(--radius);background:#FAFAF8;color:#241F21}
.checkout-note-title{margin:0;font-weight:700;font-size:1rem;line-height:1.35}
.checkout-note-body{margin:0;font-size:0.9375rem;line-height:1.55;color:#3A3336;max-width:var(--pd-measure)}
.checkout-note-body a{color:#7B1B2E;font-weight:600}
.checkout-note-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.checkout-note-cta{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:var(--radius);background:var(--accent);color:#FAFAF8;font-weight:700;text-decoration:none}
.checkout-note-cta:hover{background:#611426}
.checkout-note-cta:focus-visible{outline:3px solid #7B1B2E;outline-offset:2px}
.checkout-note-dismiss{min-height:44px;padding:0 16px;border:2px solid #D9D5CE;border-radius:var(--radius);background:transparent;color:#241F21;font:inherit;font-weight:600;cursor:pointer}
.checkout-note-dismiss:hover{background:#E5E2DB}
.checkout-note-dismiss:focus-visible{outline:3px solid #7B1B2E;outline-offset:2px}
.checkout-note-fine{margin:0;font-size:0.8125rem;line-height:1.5;color:#4A4340}
.checkout-signin-note{margin:0 0 14px;color:var(--muted);font-size:.875rem;line-height:1.5;max-width:var(--pd-measure)}
/* Scanning anchors: section tables, figures and the waveform diagram */
.pd-table-scroll{margin-top:26px}
.pd-band .doc-table th,.pd-band .doc-table td{border-bottom-color:rgba(255,255,255,.22)}
.pd-band .doc-table thead th{background:rgba(255,255,255,.12)}
.pd-figure{margin:26px 0 0;max-width:var(--pd-measure)}
.pd-figure img{display:block;width:100%;height:auto;border-radius:12px}
.pd-figure figcaption{margin-top:8px;max-width:none;font-size:.8125rem;line-height:1.5;color:var(--muted)}
.pd-figure figcaption a{color:inherit}
.pd-figure-diagram{margin-top:30px;max-width:640px}
.pd-wave{display:block;width:100%;height:auto}
.pd-wave-head{font-family:var(--font-display);font-size:15px;font-weight:700;fill:var(--text)}
.pd-wave-label{font-family:var(--font-display);font-size:13px;font-weight:600;fill:var(--muted)}
.pd-band .pd-wave-label{fill:#D9CCD2}

/* Keep intrinsic form-control widths inside the available column. */
.st-card,.st-input,.st-field,.contact-field{grid-template-columns:minmax(0,1fr)}
.st-field select,.contact-field input,.contact-field textarea{min-width:0}
.contact-grid .ss-stack{grid-template-columns:minmax(0,1fr)}
.contact-grid .contact-form{width:100%;justify-self:stretch}
.ss-header.ss-lines .ss-header-row{width:100%;grid-column:1/-1}
.hero-note{text-align:center;text-wrap:pretty}
.hero-tool:not(:first-child){margin-top:clamp(18px,2vw,28px)}
.pd-section .hero-tool{margin-inline:0}
.pd-section .pd-wrap:has(> .hero-tool){max-width:1008px}
:is(.doc-head,.account-head,.contact-head,.about-head,.hero):has(+ :is(.doc-grid,.account-body,.contact-body,.about-body,.pd-section:not(.pd-band))){padding-bottom:0}
.pd-section:not(.pd-band) + .pd-section:not(.pd-band){padding-top:clamp(12px,1.5vw,22px)}
.pd-faq-wrap{max-width:908px}
.pd-card,.pd-steps li,.doc-body,.contact-grid,.account-grid{overflow-wrap:anywhere}
@media(min-width:1000px){
  .pd-cards-3{grid-template-columns:repeat(3,minmax(0,1fr))}
  .pd-cards-3 .pd-card:last-child{grid-column:auto}
}
@media(max-width:600px){
  .hero-inner{padding-inline:18px}
  .pd-steps li{grid-template-columns:28px minmax(0,1fr);gap:8px}
  .pd-card{padding:16px}
  .doc-table th,.doc-table td{padding:10px 8px}
  .doc-table:has(thead tr > :only-child),.doc-table:has(thead tr > :nth-child(2):last-child){min-width:0;overflow-wrap:anywhere}
  .st-demo-tabs{max-width:100%;flex-wrap:wrap;border-radius:16px}
  .st-demo-tab{padding-inline:8px;min-height:36px}
}
@media(max-width:374px){
  .st-card{padding:12px}
  .st-field select{padding-inline:8px 26px;background-position:right 7px center;font-size:.875rem}
  .st-demo-tab{padding-inline:5px}
}
`;
