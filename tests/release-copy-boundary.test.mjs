import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=relative=>fs.readFile(path.join(root,relative),'utf8');
const historical=['docs/DETAIL.md','docs/RELEASE_NOTES_0_5_1.md','docs/RELEASE_REVIEW_0_5_1.md'];

test('current isolation path does not claim a general Host reload fix; old release limits remain historical',async()=>{
 for(const file of historical.slice(1)){const text=await read(file);assert(text.includes('Union Search'),file);assert(/(?:不支持|不能完整解决)/u.test(text),file);assert(/(?:风险拦截|风险处理)/u.test(text),file);}
 const detail=await read('docs/DETAIL.md');assert(detail.includes('未修改的公开原包'),'the structural lane installs the published archive');
 const zh=await read('README.md');
 for(const phrase of ['未修改的公开原包','覆盖安装','不再审查某个上游版本的形态','不碰恢复控制面']) { assert(zh.includes(phrase)||detail.includes(phrase),phrase); }
 const en=await read('docs/README.en.md');
 assert(en.includes('Union Search'));assert(en.includes('unmodified published archive'));
 assert(en.includes('duplicate-registration race'));assert(en.includes('rollback is not guaranteed'));
 const client=await read('client.js');assert(client.includes('本更新器只拦截风险'));assert(client.includes('it does not fix Host reload'));
});

test('current copy keeps source and recovery promises narrow; history keeps detailed policy',async()=>{
 const notes=await read('docs/RELEASE_NOTES_0_5_1.md');
 assert(notes.includes('同一版本'));assert(notes.includes('额外确认'));assert(notes.includes('声明不变'));assert(notes.includes('已有会话'));assert(notes.includes('不是原子替换'));assert(notes.includes('浏览器交互验收'));
 const main=await read('README.md');assert(main.includes('公开来源'));assert(main.includes('包名/版本/字节完整性'));assert(main.includes('不改动恢复控制面'));
 assert(main.includes('保留 npm 来源'));assert(main.includes('会重新下载'));assert(main.includes('不是原子替换'));assert(main.includes('不保证回滚一定成功'));
 const union=await read('docs/UNION_GENERATION_0_5_2.md'),requirements=await read('docs/WINDOWS_REQUIREMENTS.md');
 assert(union.includes('完整依赖本地代际归档'));assert(union.includes('缺包／未知／外部改变不提供可用恢复资格'));
 assert(requirements.includes('一次引导升级'));assert(requirements.includes('不需要更改全局npm源'));
});

test('README is a current quick start and links to the preserved verification history',async()=>{
 const main=await read('README.md'),requirements=await read('docs/WINDOWS_REQUIREMENTS.md'),verification=await read('docs/VERIFICATION.md'),wsl=await read('docs/WSL_STRUCTURAL_0_5_3.md'),windows=await read('docs/WINDOWS_SUPPORT.md'),detail=await read('docs/DETAIL.md');
 assert(main.includes('[验证与版本记录](<docs/VERIFICATION.md>)'));assert(main.includes('DSH 实际使用的 Node.js `>=24`'));
 assert(!/(?:^|\n)#{1,6}\s+v?\d+\.\d+\.\d+|16\/16|0\.26\.2\s*→\s*0\.29\.0/u.test(main),'historical releases and individual run results belong in the verification notes');
 for(const [file,text]of [['docs/VERIFICATION.md',verification],['docs/WSL_STRUCTURAL_0_5_3.md',wsl]]){assert(text.includes('0.29.0'),file);assert(text.includes('16/16'),file);}
 assert(verification.includes('尚未在真实 Desktop 面板上'));assert(detail.includes('四条通用不变量'));assert(windows.includes('真实网络fallback切换'));
 assert(requirements.includes('DSH实际执行插件的Node ≥24'));assert(requirements.includes('.NET Framework 4.x'));assert(requirements.includes('不需要C#编译器'));assert(requirements.includes('诊断未知并不是所有路线的统一硬阻断'));assert(requirements.includes('历史验收包不被覆盖'));assert(!/C:[\\/]|\\\\Users\\\\/.test(requirements));
 assert(verification.includes('22:12:13–22:12:29'));assert(verification.includes('没有触发旧版恢复'));assert(windows.includes('0.5.4来源修复'));assert(windows.includes('0.5.1阶段已实现的路径（历史）'));assert(windows.includes('完整依赖本地代际路线'));
 assert(detail.includes('第二台设备'));assert(detail.includes('.NET Framework 4.x'));assert(!detail.includes('真实用户升级和新界面浏览器交互尚未验收'));
 for(const file of ['docs/RELEASE_NOTES_0_5_1.md','docs/RELEASE_REVIEW_0_5_1.md'])assert((await read(file)).includes('历史快照'));
});

test('packaged copy contains no transient publication status or hard-coded npm latest value',async()=>{
 const docs=await fs.readdir(path.join(root,'docs'));
 const files=['README.md','locale/zh.json','locale/en.json',...docs.filter(file=>file.endsWith('.md')).map(file=>'docs/'+file)];
 const transient=/(?:尚未|未)发布|未推送|(?:is |has |have )?not (?:yet )?(?:been )?published|Public npm (?:remains|is) v\d|公共\s*npm[^。\n]{0,24}(?:仍为|仍是|仍|当前为)|latest\s*(?:=|：|:|指向|为)\s*[`"']?v?\d|来源修复候选|Candidate v0\.5/i;
 for(const file of files){const text=await read(file);assert(!transient.test(text),file+' embeds a time-sensitive publication state');}
 const main=await read('README.md');assert(main.includes('可用版本以管理器的实际查询为准'));assert(main.includes('dsh-plugin-update-doctor\n```'));assert(main.includes('指定某个已提供的版本'));
 assert(!/dsh-plugin-update-doctor@0\.5\.[034]/.test(main),'installation guide should not pin a stale recommended version');
});

test('Chinese and English guides link to each other and use the same install package',async()=>{
 const zh=await read('README.md'),en=await read('docs/README.en.md');
 const manifest=JSON.parse(await read('package.json'));
 assert(zh.includes('[English](<docs/README.en.md>)'));
 assert(en.includes('[简体中文](<../README.md>)'));
 assert.match(manifest.description,/DeepSeek Harness on Windows x64/);
 for(const guide of [zh,en]) assert(guide.includes('```text\n'+manifest.name+'\n```'));
 for(const lang of ['zh','en']){
  const {meta}=JSON.parse(await read(`locale/${lang}.json`));
  assert(meta.title && meta.description.includes('Windows x64'));
 }
});

test('packaged documentation contains no core research and its local links stay within shipped resources',async()=>{
 const manifest=JSON.parse(await read('package.json'));assert(manifest.files.includes('docs'));assert(!manifest.files.includes('experiments'));
 const docs=await fs.readdir(path.join(root,'docs'));assert(!docs.includes('UNION_HOT_RELOAD.md'));assert(!docs.includes('UNION_RUNTIME_HANDOFF.md'));
 const packaged=file=>file==='README.md'||file==='LICENSE'||manifest.files.some(selector=>file===selector||file.startsWith(selector+'/'));
 for(const file of ['README.md',...docs.filter(file=>file.endsWith('.md')).map(file=>'docs/'+file)]){
  const text=await read(file);
  const htmlImages=file==='README.md' ? [...text.matchAll(/<img\b[^>]+\bsrc="([^"]+)"/g)] : [];
  for(const match of [...text.matchAll(/\]\(<([^>]+)>\)/g),...htmlImages]){
   const link=match[1];if(/^[a-z][a-z0-9+.-]*:/i.test(link)||link.startsWith('#'))continue;
   const target=path.posix.normalize(path.posix.join(path.posix.dirname(file),link.split('#')[0]));
   assert(!target.startsWith('../'),file+' escapes package');assert(packaged(target),file+' links to unshipped '+target);
   assert((await fs.stat(path.join(root,target))).isFile(),file+' missing '+target);
  }
 }
 const summary=await read('docs/VERIFICATION.md');assert(!summary.includes('Union核心修复完成验证'));assert(summary.includes('本页记录更新器本身的验证'));
});
