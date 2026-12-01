# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-01 · Maker chose build: On / the on-device split completes inside the acceptance window on the preview runtime in Chromium AND WebKit for both stems modes: the platform's 4 s fixture ( — why: Fourth QA block on the flagship route, but the cause has moved: abort (round 1, fixed), sample credit (round 2, fixed), module rejection (round 3, fixed), and now the model itself cannot finish — real-path run_7e13d5e3-1f1 shows "still work (from run_7e13d5e3-1f1-infra-qa)
- 2026-11-30 · Maker chose build: On / the free on-device split completes end to end once the ORT module loads (backend fixes the COOP/COEP rejection in the same engineer run): press "Separate t — why: All blocking findings this round share one cause — the browser rejects the ORT engine module so inference never starts — with the serving fix routed to build_backend. The frontend must then prove the promised outcome (lanes, audible per-ste (from run_575aaf67-152-infra-qa)
- 2026-11-30 · Maker chose build: On / the one-press example is the real credited ccMixter song (a short excerpt, e.g. 30–60 s) and the on-device split completes inside a browser acceptance wind — why: QA blocked on the flagship route for the second round. The prior repair fixed the 2 s abort (the split now runs) but left two causes: the sample regressed to the synthesized demo with a false credit (repeat finding), and the split never com (from run_212a2134-85b-infra-qa)
- 2026-11-30 · Maker chose build: On / the on-device split completes end to end on a real song in Chromium and WebKit: press "Separate the stems" → stage-named progress → result lanes with per-s — why: QA blocked the launch on built-page defects, not on an upstream decision: the plan and copy are approved and correct, but the tool's own start path dies (stoppedNote catch fires ~2 s in, before any model load), the stems control is not driv (from run_3f5a4fe4-b69-infra-qa)
- 2026-11-30 · 隐私事实的表述规则：免费 on-device 分离"音频文件从不发送到任何地方"；只有付费 cloud 分流才把文件发到站点服务器。每页只写这一个值，不许写裸的 "nothing is uploaded" 这种与付费分流冲突的平句。 — why: 事实表（tool-specs.json privacyNote）是唯一来源；QA 以 site-fact-conflict 挡过 / 与 /pricing/ 因两种说法并存。 (from run_3f5a4fe4-b69-infra-qa)

## Open issues
- 2026-12-01 · QA keeps finding: route-1:jtbd-e2e-failed:tool-spec:on-device-split:sample:two-stem-split:acceptance_failed:on-device-split:two-stem-split: expect-audio: no sound started (0 Web Audio sources started, 0 media elements pl — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_7e13d5e3-1f1-infra-qa)
- 2026-12-01 · QA keeps finding: jtbd-e2e:no-tool-route-completed-a-real-browser-action — why: it blocked 4 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 4×] (from run_7e13d5e3-1f1-infra-qa)
- 2026-11-30 · QA keeps finding [page.home.job]: qa-agent:/: [launch tool] [done D01] The home page fails its job: a visitor cannot split a song and download stems. The tool aborts ~2 s after start and returns to its waiting state, so  — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_575aaf67-152-infra-qa)
- 2026-11-30 · The one-press example must be a short (30–60 s) excerpt of the credited ccMixter song: a full 224 s track keeps the CPU/WASM on-device split "still working" past 278 s in both Chromium and WebKit, so no route ever reache — why: Real-path run_212a2134-85b: chromium/webkit both "still working" at ~278 s, 0 Web Audio sources started; the free tier promises no speed but the acceptance window never sees completion on a full-length song. (from run_212a2134-85b-infra-qa)
- 2026-11-30 · Instrumental Maker 设计阶段首屏未画成：render_draft 8 次均被 site_browser_busy:no_free_browser 拒绝（站主 Cloudflare 浏览器配额饱和，跨两个回合持续） — why: 草稿已通过 self_check_draft（四态齐备、播放键含 Pause 切换），问题在平台渲染通道而非草稿；施工/QA 首屏对照 first_screen_brief、composition_ast 与 Components 控件表实现并自行核验 (from run_d1ba0bd9-f0d-design)

## Lessons
- 2026-12-01 · htdemucs 跑在 CPU WASM（onnxruntime-web）上不可用：即使 4 秒的验收音频，分割在 Chromium/WebKit 上跑满 ~280 秒也完不成（run_7e13d5e3-1f1 实测 278 s 仍未结束）。免费设备端路径必须用小体积量化模型（≤~30 MB ONNX），并在工作副本里实测完成时间后再交给 QA。 — why: 前三轮已分别修好 2 秒中止、示例署名、COOP/COEP 模块拒绝（均已确认生效），瓶颈已证明是 htdemucs 的计算量本身，不是页面代码；2026-12-01 的 build 决定换成轻量开源分离模型（双轨 + 四轨路径）。 (from run_7e13d5e3-1f1-infra-qa)
- 2026-11-30 · 原因：分割永远卡在 Model 阶段 30%，不是模型或 CPU 问题，而是站点的 COOP/COEP 响应头让浏览器拒绝站点自己的 ORT 引擎模块（net::ERR_BLOCKED_BY_RESPONSE，worker.mjs:159-160）。修复在服务层：/runtime/ort/*.mjs 用同源 CORP/COEP 正确下发，或去掉交叉源隔离头。修复后分割必须走完（样例≤60s），且界面在任何阶段停滞超过宽限时间时要显示可见 — why: run_575aaf67-152 的控制台证据：3× ERR_BLOCKED_BY_RESPONSE 于 ort-wasm-simd-threaded.jsep.mjs，推断从未启动；此前两轮修复只处理了表象（2s abort、样例署名）。 (from run_575aaf67-152-infra-qa)
- 2026-11-30 · After any sample-audio or credit change, verify the deployed preview (served mp3 byte length and the rendered data-shipsite-example-credit text), never the working copy; and never re-add a site-synthesized demo track or  — why: The first ccMixter fix looked right in the working copy while the preview still served the 2.8 MB synthesized mp3s with the "synthesized by this site" credit — the regression QA caught as a repeat. (from run_212a2134-85b-infra-qa)
- 2026-11-30 · Every page states the upload fact the fact sheet's way: free splits stay on the device, paid cloud splits send the file to the site's server — no unqualified 'nothing is uploaded'. — why: QA sent it back on / (from copy agent)
- 2026-11-30 · A site fact gets one value, in the fact sheet's exact words, on every page that states it — a page may not say 'nothing is uploaded' when the fact sheet says paid splits send files to the server. — why: QA sent it back on / (from copy agent)
- 2026-11-30 · 可驱动的控件要带验收脚本可定位的名字和值：stems 模式必须是名为 "stems" 的真实 select（或 radio），option 值为 "2"/"4"，选项文字不截断；一次性示例必须带 data-shipsite-example（credit 带 data-shipsite-example-credit）且点击后真的填入工具输入并跑出结果，不能只是页面下方的预渲染播放器。 — why: route-1 验收与 real-use-example 都因缺名字/值/标记挡下（D01/D20），页面"看起来有样例"不等于检查能驱动它。 (from run_3f5a4fe4-b69-infra-qa)
