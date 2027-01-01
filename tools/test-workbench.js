#!/usr/bin/env node
/** Desktop UI regression tests for 0.4. Native activities are simulated. The project tree and Git
 * repository are real disposable fixtures. A browser can request only the allow-listed operations. */
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const vm=require('node:vm');
const {pathToFileURL}=require('node:url');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright');
const {tapSessionTool} = require('./ui-session');
const {bridgeFixture}=require('./test-ui');
const root=path.resolve(process.env.WEB_ASSETS || path.join(__dirname,'../src/www'));
const origin='https://workbench.invalid';
const homepage=origin+'/index.html';
const testRoot=require.main===module ? fs.mkdtempSync(path.join(os.tmpdir(),'codex-project-ui-')) : '';
const source='export function total(items) {\n  return items.reduce((n, item) => {\n    return n + item.amount;\n  }, 0);\n}\n';
const changed=source.replace('  return items.reduce','  if (!items.length) return;\n  return items.reduce');
const filename=path.join(testRoot,'src','total.js');
function makeProject() {
  fs.mkdirSync(path.join(testRoot,'src'));
  fs.writeFileSync(filename,source);fs.writeFileSync(path.join(testRoot,'README.md'),'# 订单计算\n');
  const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=local@example.invalid',
    '-c','commit.gpgSign=false','-c','core.hooksPath=/dev/null',...args],
    {cwd:testRoot,env:{HOME:testRoot,PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1'}});
  git('init','-q','-b','feature/checkout');git('add','.');git('commit','-qm','初始化订单总额计算');
  git('branch','main');
  fs.appendFileSync(path.join(testRoot,'README.md'),'金额以分为单位。\n');
  git('add','README.md');git('commit','-qm','明确订单金额的单位','-m','说明所有金额都以分为单位，避免计算时混用元和分。');
  fs.writeFileSync(filename,changed); fs.appendFileSync(path.join(testRoot,'README.md'),'运行测试前先检查订单总额。\n');
  git('add','README.md'); fs.writeFileSync(path.join(testRoot,'review.txt'),'检查空数组\n');
}
const sandbox=vm.createContext({b64utf8:s=>Buffer.from(s).toString('base64')});
for (const src of ['workspace.js','project.js']) vm.runInContext(fs.readFileSync(path.join(root,src),'utf8'),sandbox);
const engine=vm.runInContext('({workspaceCommand,projectCommand})',sandbox);
function local(req,cwd){
  assert.ok(cwd==='/root'||cwd.startsWith('/root/'));
  const dir=path.resolve(testRoot,cwd.slice(6));
  assert.ok(dir===testRoot || dir.startsWith(testRoot+'/'));
  assert.equal(fs.realpathSync(dir),fs.realpathSync(testRoot)+dir.slice(testRoot.length));
  const cmd=Array.isArray(req) ? engine.workspaceCommand(...req) : engine.projectCommand(req);
  return execFileSync('bash',['-c',cmd.replace('exec /opt/node/bin/node','exec node')],
    {cwd:dir,encoding:'utf8',env:{PATH:process.env.PATH,HOME:testRoot,LANG:'C.UTF-8'},timeout:15000});
}
function installFixture() {
  const f=window.fixture;
  Object.assign(f,{spoken:[],imports:[],shared:[],exports:[],pictures:[],voice:0,stops:0,cancels:0});
  f.info.connectionId='connection-1';
  f.channelCalls=[];f.sentChannels=[];f.added=0;
  f.probes=[];f.cancelledProbes=[];f.direct=[];
  f.alerts={allowed:false,enabled:false,done:false,error:false,permission:false};f.alertCalls=0;
  // Simulate the native preference store across a file: document/renderer
  // reload. Only public descriptors survive. Each test owns a fresh context.
  const profiles=JSON.parse(localStorage.getItem('fixture.profiles') || '[]');
  const saveProfiles=()=>localStorage.setItem('fixture.profiles',JSON.stringify(profiles.map(p=>({...p,unlocked:false}))));
  const channelEvent=(kind,body)=>setTimeout(()=>onNative('channel',kind,JSON.stringify(body)),15);
  for (const name of ['acpNewSession','acpResume','acpProject']) {
    const original=window.Codex[name];
    window.Codex[name]=(...args)=>{Object.assign(f.info,{engine:'codex',channel:'',channelModel:'',localId:'',restricted:false,closed:false,ready:true,connectionId:'default-'+(f.fresh+1)});return original(...args);};
  }
  f.ready=()=>f.emit('acp_ready',{configOptions:f.options,agentCapabilities:{promptCapabilities:{image:true}}});
  const exec=(cmd,cwd='/root')=>{
    if(!cmd.startsWith('exec /opt/node/bin/node -e ')) throw Error('unsupported fixture job');
    const id='job-'+f.commands.push('project');
    const encoded=cmd.split("'").at(-2);
    const req=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))));
    setTimeout(async()=>{
      try { const output=await window.offlineProject(req,cwd);onNative(id,'out',output);onNative(id,'exit','0'); }
      catch(e){ console.error(String(e));onNative(id,'error','project job'); }
    },10);
    return id;
  };
  Object.assign(window.Codex,{
    exec,execIn:exec,
    alertState:()=>JSON.stringify(f.alerts),
    openAlertSettings:()=>{f.settingsOpened=(f.settingsOpened||0)+1;return 'started';},
    setAlerts:(enabled,done,error,permission)=>{f.alertCalls++;Object.assign(f.alerts,{enabled,done,error,permission});return enabled&&!f.alerts.allowed?'requested':'ok';},
    importFiles:cwd=>{f.imports.push(cwd);return 'started';},
    importZip:name=>{f.zip=name;return 'started';},
    scanProject:folder=>{
      const id='zip-123';
      const entries=[{name:'src/main.js',size:1064},{name:'src/中文.md',size:2206},{name:'package.json',size:980},{name:'imports/photo.png',size:98000}];
      setTimeout(()=>onNative('file','project_scan',JSON.stringify({id,path:folder,ok:true,entries,skipped:3})),20);return id;
    },
    exportProject:(id,indices)=>{f.exportZip={id,indices};return 'started';},
    openTranscript:()=>{f.replayRequested=true;return 'started';},
    previewImage:path=>{
      const id='thumbnail-1';
      setTimeout(()=>onNative('file','file_preview',JSON.stringify({id,ok:true,width:12,height:8,
        preview:'UklGRjIAAABXRUJQVlA4ICYAAABwAQCdASoMAAgAAUAmJaACdAFAAAD+9wpng/+bA/+zf/j3tYAAAA=='})),12);
      return id;
    },
    exportFile:(name,text,mime)=>{f.exports.push({name,text,mime});return 'started';},
    exportPng:(name,png)=>{f.png={name,png};return 'started';},
    shareText:text=>{f.shared.push(text);return 'started';},
    startVoiceInput:()=>{f.voice++;return 'started';},
    speakText:text=>{f.spoken.push(text);return 'started';},stopSpeak:()=>{f.stops++;return 'ok';},
    channelList:()=>JSON.stringify(profiles),
    saveChannelDraft:(name,base,model,protocol)=>{
      if (f.cancelSave) {channelEvent('save_cancelled',{draft:true});return 'started';}
      const id='custom-'+(++f.added);
      profiles.push({name,base,model,id,protocol,unlocked:true});saveProfiles();channelEvent('saved',{id,draft:true});return 'started';
    },
    unlockChannel:id=>{
      const profile=profiles.find(entry=>entry.id===id);if(!profile)return 'missing';
      const reconnect=f.info.channel===id && !f.info.closed;
      if (reconnect && f.info.busy) return '请先停止当前任务，再更换密钥';
      if (reconnect) Object.assign(f.info,{closed:true,ready:false,connectionId:'',localId:'',turnId:''});
      profile.unlocked=true;channelEvent('saved',{id,unlock:true,reconnect});return 'started';
    },
    probeChannel(requestId,action,id,base,model,protocol) {
      const run={requestId,action,id,base,model,protocol};
      f.probes.push(run);
      if (f.holdProbe) return 'started';
      const profile=profiles.find(p=>p.id===id);
      if (profile && !f.probeResult?.cancelled) profile.unlocked=true;
      const scope=action==='test' && model?'model':'catalog';
      const models=['workspace-1','workspace-2','team/small'];
      f.hasDraftKey=!id && !f.probeResult?.cancelled;
      channelEvent('probe',{requestId,action,id,scope,ok:true,elapsedMs:123,hasKey:f.hasDraftKey,unlocked:profile?.unlocked,
        models:scope==='catalog'?models:undefined,found:models.includes(model),...f.probeResult});
      return 'started';
    },
    useChannelKey(id,base,protocol) {
      f.hasDraftKey=profiles.some(p=>p.id===id && p.unlocked && p.base===base && p.protocol===protocol);
      return f.hasDraftKey?'ok':'locked';
    },
    clearChannelDraft(){ f.hasDraftKey=false;return 'ok'; },
    cancelChannelProbe(requestId){ f.cancelledProbes.push(requestId);return 'ok'; },
    acpStopIdle:id=>{
      if(f.info.busy)return 'busy';if(f.info.connectionId!==id)return 'changed';
      Object.assign(f.info,{ready:false,closed:true,sessionId:'',connectionId:''});return 'stopped';
    },
    acpScoped:(cwd,sid,id,restricted)=>{
      f.scope={cwd,sid,id,restricted};Object.assign(f.info,{engine:'codex',channel:id,channelModel:'',localId:'',restricted,cwd,closed:false,ready:true,sessionId:sid||'restricted-'+(++f.fresh),connectionId:'limited-'+f.fresh});
      return Codex.acpStart();
    },
    forgetChannel:(id,remove)=>{
      const idx=profiles.findIndex(p=>p.id===id);
      if(idx<0 || f.info.channel===id) return 'invalid';
      if(remove)profiles.splice(idx,1);else profiles[idx].unlocked=false;
      saveProfiles();return 'ok';
    },
    openChannel:(cwd,sid,id,model,restricted,engine)=>{
      if (f.rejectOpen)return f.rejectOpen;
      f.channelCalls.push({cwd,sid,id,model,restricted,engine});
      if(!profiles.some(p=>p.id===id && p.unlocked))return 'locked';
      Object.assign(f.info,{engine,channel:id,channelModel:model,localId:'',restricted,cwd,closed:false,ready:true,
        sessionId:sid||(engine==='direct'?'direct-':'remote-')+(++f.fresh),connectionId:'channel-'+f.channelCalls.length});
      if (engine==='direct') return 'ready';
      if(f.failChannel) { f.info.sessionId=''; return 'starting'; }
      return Codex.acpStart();
    },
    directPrompt:(connection,local,turn,text,history)=>{
      f.direct.push({connection,local,turn,text,history:JSON.parse(history)});
      Object.assign(f.info,{localId:local,turnId:turn,busy:true});return String(f.direct.length);
    },
    acpPromptFor:(connection,local,turn,text)=>{
      f.last={connection,local,turn};f.sentChannels.push(f.info.channel||'');
      return f.failChannel?'queued':Codex.acpPrompt(text);
    },
    acpPromptImages:(connection,local,turn,text,paths)=>{f.pictures.push({connection,local,turn,text,paths});return Codex.acpPrompt(text);},
    acpCancel:()=>{f.cancels++;return 'sent';}
  });
}
let total=0;
function check(test,name){assert.ok(test,name);console.log('PASS ',name);total++;}
async function main(){
  makeProject();
  const browser=await chromium.launch({args:['--disable-gpu','--disable-dev-shm-usage']});
  const errors=[];
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'zh-CN',deviceScaleFactor:1.5,reducedMotion:'reduce'});
  page.setDefaultTimeout(5500);
  page.on('pageerror',err=>{errors.push(String(err));console.error(err);});
  // file: storage across reloads is implementation-defined in Chromium; serve local assets from a stable in-process origin.
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()==='GET' && url.origin===origin && /^\/[a-z-]+\.(?:html|js|css|svg)$/.test(url.pathname))
      return route.fulfill({path:path.join(root,url.pathname.slice(1))});
    if(/^(data:|blob:)/.test(url.href)) return route.continue();
    errors.push('external resource: '+url.href);
    return route.abort();
  });
  await page.exposeFunction('offlineProject',local);
  await page.addInitScript('('+bridgeFixture.toString()+')();('+installFixture.toString()+')();');
  const el=s=>page.locator(s).first();
  const tap=async s=>{last=s; await el(s).tap();};
  const visible=s=>el(s).waitFor({state:'visible'});
  const hidden=s=>el(s).waitFor({state:'hidden'});
  const txt=s=>el(s).textContent();
  const input=()=>el('#inp').inputValue();
  const fill=t=>el('#inp').fill(t);
  const ready=()=>page.waitForFunction(()=>ACP.phase==='ready' && !state.resuming);
  const done=async text=>{await page.evaluate(t=>{fixture.chunk(t);fixture.done();},text);await visible('.assistant .macts');};
  const ask=async t=>{await fill(t);await tap('#btnSend');};
  const newChat=async()=>{await tap('#btnNew');await ready();};
  const feature=async id=>{await tapSessionTool(page,'#btnTools');await tap('#allTools [data-go='+id+']');};
  const action=async id=>{await tap('#btnAdd');await tap('#actionBody [data-go='+id+']');};
  const waitForIdle=()=>page.waitForFunction(()=>!state.busy && state.queue.length===0);
  const shot=async name=>{
    if (!process.env.SCREENSHOTS) return;
    await page.waitForFunction(()=>document.getElementById('toast').style.opacity!=='1');
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await page.screenshot({path:path.join(process.env.SCREENSHOTS,'v89-'+name+'.png')});
  };
  let last='';
  try {
    await page.goto(homepage);await ready();await shot('home');
    await tapSessionTool(page,'#btnTools');await shot('features');
    await el('#allSearch').fill('api key');
    check(await page.locator('#allTools [data-go=channels]').count()===1,'支持按 api key 搜索渠道设置');
    await el('#allSearch').fill('/changes');
    check(await page.locator('#allTools button').count()===1,'全部功能支持斜线检索');
    await tap('#allTools [data-go=changes]');await visible('.change-row');
    check((await txt('#changesBranch')).includes('feature/checkout') && await page.locator('.change-row').count()===3,'实际工作区识别分支与三类改动');
    await shot('git');await tap('#gitHistory');await visible('#historyList [data-go]');
    check(await page.locator('#historyList [data-go]').count()===2 && (await txt('#historyList')).includes('金额的单位'),'查看真实提交历史，与工作区改动分开显示');
    await tap('#historyList [data-go]');await visible('#commitFiles [data-change]');await shot('commit');
    check((await txt('#commitMeta')).includes('避免计算') && (await txt('#commitFiles')).includes('README.md'),'提交详情含说明、父提交与变化文件');
    await tap('#commitFiles [data-change]');await visible('#patchView .add');
    check((await txt('#patchView')).includes('金额以分为单位') && !(await txt('#patchView')).includes('运行测试前') && !await el('#changeOpen').count(),'已提交的差异不混入当前暂存区，不误开工作区文件');
    await tap('#workBack');await visible('#commitMeta');await tap('#workBack');await tap('#gitBranches');await visible('#branchList [data-go]');
    await tap('#branchList [data-go]:has-text("main")');await visible('#historyList [data-go]');
    check(await page.locator('#historyList [data-go]').count()===1 && (await txt('#changesBranch')).includes('main'),'本地分支可以独立查看历史');
    await tap('#historyList [data-go]');await visible('#commitFiles [data-change]');await tap('#commitFiles [data-change]:has-text("total.js")');await visible('#patchView .add');
    await tap('#reviewFile');await hidden('#work');
    check(/提交 [a-f0-9]{40}/.test(await input()) && (await input()).includes('src/total.js') && !await page.evaluate(()=>fixture.prompts.length),'从历史差异起草包含完整提交 ID 与文件路径的审查请求');
    await fill('');await feature('changes');await visible('#gitChanges .change-row');
    check((await txt('#changesBranch')).includes('feature/checkout') && fs.readFileSync(filename,'utf8')===changed,'浏览其他分支不会切换工作区或覆盖未保存内容');
    await tap('.change-row:has-text("total.js")');await visible('#patchView .add');
    check((await txt('#patchView')).includes('if (!items.length)') && (await txt('#diffStats')).includes('+1'),'查看指定文件真实差异');
    await shot('diff');await tap('#reviewFile');await hidden('#work');
    check((await input()).includes('src/total.js') && !await page.evaluate(()=>fixture.prompts.length),'审查只填入所选路径，等待发送');
    await fill('/sear');await visible('#commandList');await el('#inp').press('Tab');await visible('#searchNeedle');
    check((await input())==='' && !await page.evaluate(()=>fixture.prompts.length),'Tab 选中当前指令，不向模型发送指令文本');
    await el('#searchNeedle').fill('item.amount');await tap('#sourceSearch .action');await visible('#matchList button');
    check((await txt('#matchList')).includes('4 行'),'从斜线指令搜索子目录中文本并标明行号');
    await tap('#matchList button');await visible('#fileText mark');
    check((await txt('#fileText mark')).includes('item.amount'),'打开命中结果并高亮正确行');
    await tap('#fileUp');await visible('#matchList button');
    check(await el('#searchNeedle').inputValue()==='item.amount','返回搜索结果保留检索词');
    await tap('#matchList button');await visible('[data-file=edit]');await tap('[data-file=edit]');
    await el('#sourceEdit').fill(source);await shot('editor');await tap('#workClose');await visible('#editDiscard');await tap('#editStay');
    check(await el('#sourceEdit').inputValue()===source,'误触返回时保护未保存的代码');
    fs.appendFileSync(filename,'// 外部修改\n');
    await tap('#editSave');await visible('.inline-error');
    check((await txt('.inline-error')).includes('别处修改') && fs.readFileSync(filename,'utf8').endsWith('外部修改\n'),'真实文件发生冲突时不覆盖，保留草稿');
    await tap('#workBack');await tap('#editDrop');await visible('[data-file=edit]');await tap('[data-file=edit]');
    await el('#sourceEdit').fill(source);await tap('#editSave');await visible('#fileText');
    check(fs.readFileSync(filename,'utf8')===source && (await txt('#fileText'))===source,'编辑后写入实际项目文件并回读');
    await tap('[data-file=save]');
    check(await page.evaluate(()=>fixture.exports[0].name==='total.js' && fixture.exports[0].mime==='text/plain'),'项目文本可以单独导出');
    await tap('#fileAttach');await hidden('#files');
    await fill('我想再看 @README');await tap('#commandList [data-index="0"]');await visible('#matchList button');await tap('#matchList button');await visible('#fileText');await tap('#fileAttach');
    check(await page.locator('#attachment .chip').count()===2 && (await input()).includes('我想再看'),'@ 文件名查找和多条引用不覆盖草稿');
    await tap('[data-remove="0"]');await action('import');
    await page.evaluate(()=>onNative('file','file_import',JSON.stringify({ok:true,cwd:'/root',files:[{path:'/root/imports/note.txt',size:60},{path:'/root/imports/example.png',size:74}]})));
    await visible('[data-go=images]');await tap('[data-go=images]');
    check(await page.locator('#attachment .chip').count()===3 && (await txt('#attachment')).includes('随图发送') && await page.evaluate(()=>!fixture.prompts.length),'导入回调仅加入草稿，原图内容需要明确选择');
    await tap('[data-view="2"]');await tap('#actionBody [data-go=preview]');await page.waitForFunction(()=>document.querySelector('#imagePreview')?.naturalWidth===12);
    await tap('#imageZoom');
    check(await page.evaluate(()=>document.querySelector('#imagePreview').style.width==='200%' && !JSON.stringify(localStorage).includes('UklGRjIAAABX')),'本地图片预览可以放大，显示数据不会写入存储');
    await tap('#workClose');
    await tap('#btnSend');
    check(await page.evaluate(()=>fixture.pictures.length===1 && fixture.pictures[0].paths==='["/root/imports/example.png"]' && fixture.prompts[0].includes('/root/README.md') && !fixture.prompts[0].includes('example.png')),'图文请求只携带选中的图片和其他引用路径');
    await done('示例图片与文字已收到');
    await tap('#btnMic');await page.evaluate(()=>onNative('voice','voice_input',JSON.stringify({ok:true,text:'语音草稿'})));
    check(await input()==='语音草稿' && await page.evaluate(()=>fixture.prompts.length===1),'系统语音回调填入草稿，不会自动发送');
    await tap('.assistant [data-action=more]');await tap('[data-go=speak]');await tap('[data-go=silence]');
    check(await page.evaluate(()=>fixture.spoken[0]==='示例图片与文字已收到' && fixture.stops===1),'回复可交给系统朗读，并可手动停止');
    await action('import');await newChat();
    await page.evaluate(()=>onNative('file','file_import',JSON.stringify({ok:true,cwd:'/root',files:[{path:'/root/imports/late.png'}]})));
    check(!await el('#attachment').isVisible(),'切换会话后导入结果不会串入新对话');
    await tap('#btnAdd');await shot('plus');await tap('#actionBody [data-go=goal]');
    await el('#goalInput').fill('检查边界条件');await tap('#actionBody [data-go=save]');
    await fill('/plan');await el('#inp').press('Enter');await ask('分析订单总额计算');
    check(await page.evaluate(()=>fixture.prompts.at(-1).includes('检查边界条件') && fixture.prompts.at(-1).includes('只读分析')),'会话目标与先给计划会作为可见要求发送');
    await page.evaluate(()=>{
      for (const [id,title] of [['a','读取订单模块'],['b','查找相关测试'],['c','核对输入约束']]) fixture.update({sessionUpdate:'tool_call',status:'completed',toolCallId:id,title,content:[{type:'text',text:'临时工具正文'}]});
      fixture.chunk('### 空数组会返回 undefined\n\n建议保留 `reduce` 的初始值，让空数组也返回数字。');
    });
    await fill('下一条：列出测试点');await tap('#btnQueue');await fill('也检查金额为零的订单');await shot('queue');await tap('#btnQueue');
    await tap('#queueBar [data-q=list]');await tap('[data-go=first-1]');
    check((await txt('.queue-item')).includes('金额为零'),'排队期间可以调整顺序');
    await tap('[data-go=edit-1]');check(await input()==='下一条：列出测试点','撤回排队消息回填草稿');
    await page.evaluate(()=>fixture.done());await page.waitForFunction(()=>fixture.prompts.at(-1).includes('金额为零'));
    check(await input()==='下一条：列出测试点' && await page.evaluate(()=>state.busy && state.queue.length===0),'自动发出队首而不清空下一条草稿');
    await visible('.step-group');check(!await el('.step-group .tool').isVisible(),'多个工具步骤在回复后自动收起');
    await tap('.step-group summary');await visible('.tool-h');await tap('.tool-h');await visible('.tool-b');
    check(!await page.evaluate(()=>JSON.stringify(localStorage).includes('临时工具正文')),'展开工具不把内容写入会话存储');
    await tap('#btnInterrupt');
    check(await page.evaluate(()=>fixture.cancels===1 && state.stopping && state.queue.length===1 && !fixture.prompts.at(-1).includes('列出测试点')),'中断后发送先等待真实取消确认');
    await page.evaluate(()=>fixture.done('cancelled'));await page.waitForFunction(()=>fixture.prompts.at(-1).includes('列出测试点'));
    check(await page.evaluate(()=>fixture.prompts.filter(s=>s.includes('列出测试点')).length===1),'确认中断后新问题只发送一次');
    await fill('断线后不要自动发');await tap('#btnQueue');await page.evaluate(()=>fixture.emit('acp_error','连接异常'));
    check((await txt('#queueBar')).includes('已暂停'),'报错后队列暂停');
    await page.reload();await ready();await visible('#queueBar');
    check(await page.evaluate(()=>fixture.prompts.length===0 && state.queue.length===1 && state.plan && state.goal==='检查边界条件'),'重载后恢复目标与暂停的队列，不自行继续');
    await tap('#queueBar [data-q=resume]');await done('用户手动继续后才执行');await waitForIdle();
    check(await page.evaluate(()=>fixture.prompts.length===1 && fixture.prompts[0].includes('断线后不要自动发')),'明确继续后仅发送一次');

    await newChat();await ask('梳理本次代码变更');
    await done('### 发布前检查\n\n本次测试覆盖了中文工作区和重命名。\n\n- 保留原始记录\n- 检查导出的文本\n\n环境示例 token=unsharedExample123');
    await tap('.assistant [data-action=star]');await tap('.assistant [data-action=quote]');
    check((await input()).includes('> ### 发布前检查') && await page.evaluate(()=>state.messages.at(-1).starred),'收藏和引用正文不重新发送');
    await fill('');await tap('.assistant [data-action=share]');await visible('#shareNext');
    check(await page.locator('.share-row input:checked').count()===1,'单条分享默认只勾选当前消息');
    await tap('#shareNext');await visible('#sharePreview');
    check((await txt('#sharePreview')).includes('[已隐藏]') && !(await txt('#sharePreview')).includes('梳理本次代码变更'),'单条预览默认隐藏敏感值且无未选择的上下文');
    await tap('#workBack');check(await page.locator('.share-row input:checked').count()===1,'从预览返回保留选择范围');
    await tap('#pickAll');await tap('#shareNext');await tap('#shareFormats [data-kind=html]');await shot('export');
    await tap('#saveShare');await tap('#textShare');
    check(await page.evaluate(()=>fixture.exports.at(-1).mime==='text/html' && fixture.exports.at(-1).text.includes('梳理本次代码变更') &&
      !fixture.exports.at(-1).text.includes('unsharedExample123') && fixture.shared.at(-1).includes('[已隐藏]') && !fixture.shared.at(-1).includes('<html')),
    '保存独立网页和分享纯文字均采用选定范围和遮盖结果');
    await page.evaluate(()=>{
      const paint=CanvasRenderingContext2D.prototype.fillText;fixture.drawn=[];
      CanvasRenderingContext2D.prototype.fillText=function(t,...rest){fixture.drawn.push(t);return paint.call(this,t,...rest);};
    });
    await tap('#makeCard');await visible('#cardCanvas canvas');await tap('#cardThemes [data-tone="1"]');await shot('card');await tap('#cardSave');
    const png=Buffer.from(await page.evaluate(()=>fixture.png.png),'base64');
    check(png.toString('hex',0,8)==='89504e470d0a1a0a' && png.readUInt32BE(16)===960 && png.readUInt32BE(20)>300 &&
      await page.evaluate(()=>fixture.png.name.endsWith('.png') && fixture.drawn.join('').includes('[已隐藏]') && !fixture.drawn.join('').includes('unsharedExample123')),
      '长图传给系统的是 960 像素的 PNG，只绘制选中的已遮盖正文');
    check(await page.evaluate(()=>fixture.drawn.includes('发布前检查') && fixture.drawn.includes('检查导出的文本') && !fixture.drawn.includes('### 发布前检查')),
      '回复标题和列表在长图上单独排版');
    check(await page.evaluate(()=>{
      const ctx=document.createElement('canvas').getContext('2d');
      const blocks=ChatCard.paginate(ctx,[{role:'user',text:'### 保持原样'},
        {role:'assistant',text:'```js\n# 注释\n- 字面内容\n```\n- '+'这是一条很长的列表内容'.repeat(6)}])[0].blocks;
      const [label,comment,literal,bullet,continued]=blocks[1].lines;
      return blocks[0].lines[0].text==='### 保持原样' && label.kind==='language' && comment.kind==='code' && comment.text==='# 注释' &&
        literal.text==='- 字面内容' && bullet.kind==='bullet' && bullet.first && !continued.first;
    }),'用户原文与代码保留字面内容，长列表换行时不重复项目符号');
    if(process.env.SCREENSHOTS) fs.writeFileSync(path.join(process.env.SCREENSHOTS,'v89-poster.png'),png);
    await tap('#workBack');
    await tap('#shareFormats [data-kind=json]');await tap('#saveShare');await tap('#tryReplay');
    check((await txt('#replayPosition'))==='1 / 2' && await page.locator('.replay-message:visible').count()===1,'试播从第一条消息开始');
    await tap('#replayNext');await shot('replay');
    check(await page.locator('.replay-message:visible').count()===2 && !(await txt('#workBody')).includes('unsharedExample123'),'回放进度仅显示到所选位置，遵循导出遮盖规则');
    await tap('#replayPlay');await tap('#replayPlay');
    check(await txt('#replayPosition')==='1 / 2' && await txt('#replayPlay')==='播放','回放结束后可以从头播放并暂停');
    await tap('#replaySpeed');await tap('#replaySpeed');await tap('#replayPlay');await page.waitForFunction(()=>document.querySelector('#replayPosition').textContent==='2 / 2');
    check(await txt('#replaySpeed')==='4×' && await txt('#replayPlay')==='重新播放','四倍速推进到末条后停止');
    await tap('#replayPrev');await tap('#replayFull');
    check(await page.locator('.replay-message:visible').count()===2,'回放时可以直接浏览全文');
    await tap('#workClose');await feature('replay');await tap('#workBody [data-go=open]');
    await page.evaluate(()=>onNative('file','file_transcript',JSON.stringify({ok:true,text:fixture.exports.at(-1).text})));
    await visible('#replayProgress');
    check(await page.evaluate(()=>fixture.replayRequested && fixture.exports.at(-1).mime==='application/json' && fixture.prompts.length===2),'系统文件选择回调打开回放 JSON，未提交引擎请求');
    await tap('#workClose');await tap('.assistant [data-action=more]');await tap('#actionBody [data-go=branch]');await ready();
    check((await input()).includes('原对话摘录') && (await input()).includes('发布前检查') && await page.evaluate(()=>state.origin && state.messages.length===0 && fixture.prompts.length===2),'从回答分叉只生成独立草稿，不自动重放原任务');
    await tap('#threadBar [data-go=origin]');await ready();
    check(await page.evaluate(()=>state.messages.length===2 && state.messages.at(-1).starred) && !await input(),'从分叉返回保存的原对话');
    await tap('#btnDrawer');await tap('#sessionTabs [data-filter=stars]');await el('#sessionSearch').fill('重命名');
    check((await txt('#sessionList')).includes('重命名') && await page.locator('.ditem').count()===1,'收藏过滤和正文检索可组合');
    await tap('[data-chat]');await visible('.located');await tap('#btnDrawer');await tap('.ditem.active [data-more]');await tap('#btnPin');
    check(await page.evaluate(()=>store.items.find(c=>c.id===state.id).pinned),'置顶状态持久化');
    await tap('.ditem.active [data-more]');await tap('#btnArchive');await ready();await tap('#btnDrawer');
    await tap('#sessionTabs [data-filter=archive]');
    check((await txt('#sessionList')).includes('梳理本次代码变更') && await page.locator('.ditem').count()===1,'归档当前对话后可找回记录');
    await tap('#sessionList [data-more]');await tap('#btnArchive');await tap('#sessionTabs [data-filter=stars]');await tap('[data-chat]');await ready();
    await feature('stars');await tap('#findResults button');await visible('.located');
    check((await txt('.located')).includes('发布前检查'),'从星标定位到原消息');
    await tap('.assistant [data-action=more]');await tap('#actionBody [data-go=retry]');await ready();
    check(await input()==='梳理本次代码变更' && await page.evaluate(()=>fixture.prompts.length===2),'重新提问只提取原问题，可修改后发送');
    await fill('');await feature('mention');await tap('#findResults button:has-text("梳理本次代码变更")');await tap('#workBody [data-go="1"]');
    check((await input()).includes('> ### 发布前检查'),'选择其他会话中的一条回复引用');
    await fill('');await feature('prompts');await tap('#addTemplate');await el('#templateTitle').fill('合并前检查');await el('#templateBody').fill('请检查测试覆盖范围');await tap('#saveTemplate');
    await el('#templateSearch').fill('合并前');await tap('#templateList .choice');
    check(await input()==='请检查测试覆盖范围','创建、检索、复用自定义常用提示');
    await feature('model');await visible('#modelPicker');await el('#modelQuery').fill('Test');
    check(await page.locator('#modelList button[data-i]').count()===1 &&
      await el('#modelList button[data-i]').getAttribute('data-value')==='codex-test','从全部功能进入同一面板并按名称筛选模型');
    await tap('#modelList button[data-i]');await visible('#modelList button.selected[data-value="codex-test"]');
    check(await txt('#modelLabel')==='Codex Test' && await page.evaluate(()=>modelValue('model')==='codex-test') &&
      await input()==='请检查测试覆盖范围','筛选后按真实 ID 切换模型，保留未发出的输入');
    await tap('#modelPrefs');await visible('#sheet');await tap('#btnPrefs');
    await tap('.tones [data-tone=blue]');await el('#pref-size').selectOption('large');await el('#pref-enter').selectOption('no');await shot('prefs');await tap('#workClose');
    await page.reload();await ready();
    check(await page.evaluate(()=>document.documentElement.dataset.tone==='blue' && document.documentElement.dataset.size==='large' && !Workbench.enterSends()),'配色、字号和键盘偏好跨重载生效');
    await el('#inp').press('End');await el('#inp').press('Enter');
    check((await input()).includes('\n') && !await page.evaluate(()=>fixture.prompts.length),'外接键盘可以切到 Enter 换行');
    await el('#inp').press('Control+Enter');await done('示例代码\n\n```js\nconst total = 0;\n```');
    check(await page.evaluate(()=>fixture.prompts.length===1),'Ctrl + Enter 明确发送');
    await ask('检查键盘停止');await fill('@');await visible('#commandList');
    const cancelled=await page.evaluate(()=>fixture.cancels);
    const escape=options=>el('#inp').dispatchEvent('keydown',{key:'Escape',bubbles:true,cancelable:true,...options});
    await escape();await hidden('#commandList');await escape();await escape({repeat:true});await escape({isComposing:true});
    check(await page.evaluate(n=>fixture.cancels===n && state.busy && !state.stopping,cancelled),'单按 Esc、长按和输入法组字不会误停回复，指令列表优先关闭');
    await page.evaluate(()=>{for(let i=0;i<2;i++)document.querySelector('#inp').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));});
    check(await page.evaluate(n=>fixture.cancels===n+1 && state.stopping,cancelled) && await input()==='@','输入框内连按两次 Esc 只停止本轮一次，保留草稿');
    await page.evaluate(()=>fixture.done('cancelled'));await fill('');
    await tap('.code [data-action=saveCode]');await el('#sourceName').fill('snippet.js');await tap('#editSave');await visible('#fileText');
    check(fs.readFileSync(path.join(testRoot,'snippet.js'),'utf8')==='const total = 0;','回答中的代码块可以直接另存到工作区');
    await tap('#fileClose');await feature('project');await el('#folderInput').fill('新项目');await tap('#folderCreate');await hidden('#work');await ready();
    check(fs.statSync(path.join(testRoot,'新项目')).isDirectory() && await page.evaluate(()=>state.cwd==='/root/新项目'),'创建实际项目目录并在该目录开启对话');
    await tap('#btnWorkspace');await visible('#projectList');await tap('#projectList [data-favorite]');
    check(await el('#projectList [data-favorite]').getAttribute('aria-pressed')==='true' && (await txt('#projectStatus')).includes('新项目'),'首页目录可加入本机收藏，保持当前工作区');
    await tap('#projectBrowse');await visible('#fileTools');await tap('[data-file=create]');await el('#sourceName').fill('hello.txt');await el('#sourceEdit').fill('你好项目');await tap('#editSave');await visible('#fileText');
    check(fs.readFileSync(path.join(testRoot,'新项目','hello.txt'),'utf8')==='你好项目','子项目浏览器可新建 UTF-8 文件');
    await tap('#fileClose');await page.keyboard.press('Control+k');await visible('#allSearch');await tap('#workClose');
    await ask('当前问题');await fill('接下来');await tap('#btnQueue');
    await page.evaluate(()=>{fixture.done();fixture.info.connectionId='another-connection';});
    await page.waitForFunction(()=>document.querySelector('#queueBar').textContent.includes('已暂停'));
    check(await page.evaluate(()=>!fixture.prompts.includes('接下来')),'连接标识改变时暂停，不跨连接自动发问');
    await tap('#queueBar [data-q=list]');await tap('[data-go=drop-0]');await hidden('#queueBar');
    await feature('replay');await el('#replayPaste').fill(JSON.stringify({format:'codex-mobile-chat-v1',cwd:'/different',sid:'unknown',messages:[
      {role:'assistant',text:'<strong>原样显示</strong>',ref:'/root/example.png'}, {role:'user',text:'未选后续'}]}));
    await tap('#readReplay');
    check(await page.locator('.replay-message strong').count()===0 && (await txt('.replay-message')).includes('<strong>'),'导入消息中的标记按原样显示，不解析为网页');
    const sentBeforeReplay=await page.evaluate(()=>fixture.prompts.length);
    await tap('#replayFork');await ready();
    check(!(await input()).includes('未选后续') && (await input()).includes('原样显示') &&
      await page.evaluate(count=>state.cwd==='/root/新项目' && state.refs.length===0 && fixture.prompts.length===count,sentBeforeReplay),
      '从回放引用只生成已查看部分的草稿，不接管项目、不携带附件、不自动发送');
    await ask('首条');await fill('后续');await tap('#btnQueue');await tap('#btnSend');await page.evaluate(()=>fixture.done('cancelled'));
    check((await txt('#queueBar')).includes('已暂停') && !await page.evaluate(()=>fixture.prompts.includes('后续')),'普通停止保持余下队列暂停');
    await ask('再问一条');await fill('临时优先问题');await tap('#btnInterrupt');await page.evaluate(()=>fixture.done('cancelled'));
    await page.waitForFunction(()=>fixture.prompts.at(-1)==='临时优先问题');await done('处理完优先问题');
    check((await txt('#queueBar')).includes('已暂停') && !await page.evaluate(()=>fixture.prompts.includes('后续')),'中断并发送一条新问题不会重新启用暂停的任务');
    await feature('channels');await tap('#addService');
    await el('#serviceName').fill('工作渠道');await el('#serviceUrl').fill('http://service.invalid/v1');await el('#serviceModel').fill('workspace-2');await tap('#saveService');
    check((await txt('#serviceError')).includes('HTTPS') && await page.evaluate(()=>!fixture.added),'不安全的渠道地址不会进入密钥步骤');
    await el('#serviceUrl').fill('https://service.invalid/v1/responses');await tap('#saveService');
    check((await txt('#serviceError')).includes('根地址') && await page.evaluate(()=>!fixture.added),'避免重复拼接 Responses 接口');
    await el('#serviceProtocol').selectOption('chat');await el('#serviceUrl').fill('https://service.invalid/v1/chat/completions');await tap('#saveService');
    check((await txt('#serviceProtocolNote')).includes('/chat/completions') && (await txt('#serviceError')).includes('根地址') && await page.evaluate(()=>!fixture.added),'Chat Completions 与 Responses 分开选择，地址不重复拼接');
    const finishProbe=()=>page.waitForFunction(()=>!document.querySelector('#testService').disabled);
    await tap('#testService');await tap('#fetchModels');
    check(await page.evaluate(()=>!fixture.probes.length),'测试和拉取共用地址校验，具体接口路径不会发起请求');
    await el('#serviceUrl').fill('https://service.invalid/v1');await el('#serviceModel').fill('');
    await shot('channel-add');
    await tap('#testService');await finishProbe();
    check((await txt('#serviceStatus')).includes('列表接口可用') && await page.evaluate(()=>fixture.probes[0].model==='' && !fixture.added),
      '模型留空只测试目录接口，不保存渠道');
    await page.evaluate(()=>{fixture.holdProbe=true;});
    await tap('#fetchModels');await visible('#cancelProbe');
    check(await el('#testService').isDisabled() && await el('#saveService').isDisabled(),'模型拉取期间无法重复检测或保存');
    await el('#serviceUrl').fill('https://second.invalid/v1');
    await page.evaluate(()=>{
      const old=fixture.probes.at(-1);
      onNative('channel','probe',JSON.stringify({...old,models:['old-model'],hasKey:true}));
    });
    check(await page.evaluate(()=>!fixture.hasDraftKey && fixture.cancelledProbes[0]===fixture.probes.at(-1).requestId) &&
      !(await el('#serviceQuery').count()) && await el('#changeDraftKey').isHidden(),'改地址清除草稿密钥，拦截前一个地址的模型列表');
    await tap('#fetchModels');await tap('#cancelProbe');
    check(await el('#testService').isEnabled() && (await txt('#serviceStatus')).includes('取消'),'拉取中可手动取消');
    await tap('#fetchModels');
    await page.evaluate(()=>{fixture.hasDraftKey=true;});
    await el('#serviceModel').fill('new-model');
    check(await page.evaluate(()=>!fixture.hasDraftKey && fixture.cancelledProbes.at(-1)===fixture.probes.at(-1).requestId)
      && await el('#changeDraftKey').isHidden(),'首次检测中修改模型会取消请求并清除尚未显示的密钥');
    await el('#serviceModel').fill('');
    await page.evaluate(()=>{fixture.holdProbe=false;fixture.probeResult={cancelled:true};});
    await tap('#testService');await finishProbe();
    check((await txt('#serviceStatus')).includes('取消') && await el('#saveService').isEnabled(),'系统密钥窗口取消后恢复操作');
    await page.evaluate(()=>{fixture.probeResult={error:'渠道未授权，请检查 API Key 和模型权限'};});
    await tap('#fetchModels');await finishProbe();
    check((await txt('#serviceStatus')).includes('未授权') && await el('#changeDraftKey').isVisible(),'鉴权失败后能重新输入密钥');
    await tap('#changeDraftKey');
    await page.evaluate(()=>{fixture.probeResult={models:[]};});
    await tap('#fetchModels');await finishProbe();
    check((await txt('#serviceStatus')).includes('手动填写') && await el('#serviceModel').isEnabled(),'目录为空仍可手填模型');
    await el('#serviceModel').fill('manual-1');await tap('#testService');await finishProbe();
    check((await txt('#serviceStatus')).includes('Chat Completions 流式测试通过') && await page.evaluate(()=>fixture.probes.at(-1).model==='manual-1'),
      '手填模型可直接测试流式协议');
    await el('#serviceProtocol').selectOption('responses');
    check(await page.evaluate(()=>!fixture.hasDraftKey) && !(await txt('#serviceStatus')),'改协议清除旧检测结果与密钥');
    await el('#serviceProtocol').selectOption('chat');await el('#serviceUrl').fill('https://service.invalid/v1');await el('#serviceModel').fill('');
    await page.evaluate(()=>{fixture.probeResult=null;});
    await tap('#fetchModels');await visible('#serviceQuery');
    check(await page.evaluate(()=>fixture.probes.at(-1).model==='' && fixture.probes.at(-1).action==='models' && !fixture.added) &&
      await page.locator('#serviceResults .choice').count()===3,'添加渠道时无需先填模型 ID 即可拉取模型');
    await page.evaluate(()=>{fixture.probeResult={error:'模型目录请求超时'};});
    await tap('#fetchModels');await finishProbe();
    check(!await el('#serviceQuery').count() && (await txt('#serviceStatus')).includes('超时'),'刷新失败不会继续展示过期的模型目录');
    await page.evaluate(()=>{fixture.probeResult=null;});
    await tap('#fetchModels');await visible('#serviceQuery');
    await el('#serviceQuery').fill('SPACE-2');await el('#serviceQuery').press('Enter');await tap('#serviceResults .choice');
    check(await el('#serviceModel').inputValue()==='workspace-2' && await page.evaluate(()=>!fixture.added && fixture.hasDraftKey) &&
      (await txt('#serviceHint')).includes('费用'),'搜索回车不提交，点选回填并提示测试费用');
    await tap('#testService');await finishProbe();await shot('channel-test');
    check((await txt('#serviceStatus')).includes('123 ms') && await page.evaluate(()=>fixture.probes.at(-1).action==='test' &&
      fixture.probes.at(-1).protocol==='chat' && fixture.probes.at(-1).model==='workspace-2' && !fixture.channelCalls.length),'用选择的协议和模型测试，显示耗时');
    await page.evaluate(()=>{fixture.cancelSave=true;});await tap('#saveService');await finishProbe();
    check(await el('#saveService').isEnabled() && await el('#serviceModel').inputValue()==='workspace-2','取消保存后保留表单');
    await page.evaluate(()=>{fixture.cancelSave=false;});await tap('#saveService');await visible('#useChannel');
    check(await page.evaluate(()=>fixture.added===1 && !fixture.channelCalls.length && document.querySelectorAll('input[type=password]').length===0),'渠道由原生弹窗接收密钥，创建后不会自动切换或发送');
    await tap('#testService');await finishProbe();
    check((await txt('#serviceStatus')).includes('流式测试通过') && await page.evaluate(()=>fixture.probes.at(-1).id==='custom-1') &&
      !await el('#serviceQuery').count(),'已保存渠道的测试连接独立于拉取模型');
    await tap('#fetchModels');await visible('#serviceQuery');await shot('channel');
    check((await txt('#serviceStatus')).includes('已找到') && await page.locator('#serviceResults .choice').count()===3,'拉取后标记目录中的当前模型');
    await el('#serviceQuery').fill('small');await tap('#serviceResults .choice');
    check(await el('#storedModel').inputValue()==='team/small' && (await txt('.profile')).includes('Chat Completions') &&
      (await txt('.profile')).includes('https://service.invalid/v1') && await page.evaluate(()=>fixture.added===1 && !fixture.channelCalls.length),
      '检索并选择新模型只生成待确认配置，复用原地址、密钥和协议');
    await tap('#testService');await finishProbe();
    check(await page.evaluate(()=>fixture.probes.at(-1).model==='team/small' && JSON.parse(Codex.channelList())[0].model==='workspace-2'),
      '所选模型可直接测试，原渠道默认型号未改动');
    await tap('[data-go=duplicate]');
    check(await el('#serviceModel').inputValue()==='team/small' && await el('#serviceProtocol').inputValue()==='chat' &&
      await el('#serviceUrl').inputValue()==='https://service.invalid/v1' && await page.evaluate(()=>fixture.added===1 && fixture.hasDraftKey),
      '仍可显式复制渠道，新表单复用已确认密钥');
    await tap('#workBack');await tap('[data-go=select-custom-1]');await tap('#useChannel');await ready();
    check(await page.evaluate(()=>state.channel==='custom-1' && !state.messages.length && !state.queue.length && state.cwd==='/root/新项目') && (await txt('#modelLabel'))==='workspace-2','换渠道创建空会话，保留项目，不带入旧消息和队列');
    await tap('#btnModel');await tap('#manageProvider');await visible('#fetchModels');
    check(await el('#testService').isVisible() && await el('#storedModel').inputValue()==='workspace-2','自定义模型选择面板可直达当前渠道测试与拉取');
    await tap('#workClose');
    await ask('检查工作渠道');await page.evaluate(()=>{onNative('acp','acp_error','旧服务断开','connection-1');onNative('acp','acp_done','{}','connection-1');});
    check(await page.evaluate(()=>state.busy && !state.acpMsg.error && fixture.sentChannels.at(-1)==='custom-1'),'旧连接迟到的完成和异常事件均不终止当前回合');
    await tap('#threadBar [data-go=channels]');await tap('[data-go=default]');
    check(await page.evaluate(()=>state.busy && state.channel==='custom-1'),'运行中阻止切回默认渠道');
    await tap('#workClose');await done('这是一条独立渠道回复');
    const saved=await page.evaluate(()=>({id:state.id,sid:state.sid,count:fixture.prompts.length}));
    check(await page.evaluate(()=>ACP.auth==='unknown' && store.read(state.id).channel===state.channel),'自定义服务回复不会标记默认账号已登录，记录保留渠道 ID');
    await tap('#threadBar [data-go=channels]');await tap('[data-go=default]');await ready();
    check(await page.evaluate(()=>!state.channel && !fixture.info.channel && !state.messages.length),'切回默认服务不复用自定义渠道的引擎');
    await tap('#btnDrawer');await tap('[data-chat="'+saved.id+'"]');await ready();
    check(await page.evaluate(s=>fixture.channelCalls.at(-1).sid===s.sid && fixture.prompts.length===s.count && state.channel==='custom-1',saved),'打开旧对话只提交原来的渠道、项目和会话，不重放内容');
    await page.reload();await visible('#engineNotice');await fill('待确认的草稿');await el('#inp').press('Control+Enter');
    check(await el('#historyNotice').isHidden() && (await txt('#engineDetail')).includes('API Key'),'渠道待解锁时只显示一个明确的连接提示');
    check(await page.evaluate(()=>state.readOnly && !fixture.prompts.length && !fixture.sentChannels.length && !fixture.commands.length && ACP.mode==='native') && (await txt('.assistant')).includes('独立渠道回复'),'重启后渠道上锁，只能查看本地记录，不发送也不回退');
    await tap('#btnRetry');await tap('#fetchModels');await visible('#serviceQuery');
    check((await txt('#useChannel')).includes('重新连接') && await page.evaluate(()=>!fixture.sentChannels.length),'已锁渠道输入密钥后自动继续拉取，不重发消息');
    await tap('#useChannel');await ready();
    check(await input()==='待确认的草稿' && await page.evaluate(s=>!state.readOnly && !fixture.prompts.length && state.sid===s.sid,saved),'解锁并重连恢复原上下文，保留草稿等待手动发送');
    await page.evaluate(()=>{fixture.info.channel='';});await tap('#btnSend');
    check(await input()==='待确认的草稿' && await page.evaluate(()=>!fixture.prompts.length && state.readOnly),'发送前发现服务已变更时不提交，保留输入内容');
    await page.evaluate(()=>{fixture.failChannel=true;});await newChatWithoutReady();
    async function newChatWithoutReady(){await tap('#btnNew');await page.waitForFunction(()=>ACP.phase==='starting');}
    await ask('不要改用其他服务');await page.evaluate(()=>fixture.emit('acp_start_error','启动未完成'));
    check(await page.evaluate(()=>!state.busy && state.channel==='custom-1' && !fixture.commands.length && ACP.mode==='native' && fixture.sentChannels.join()==='custom-1'),'自定义渠道启动失败不把排队的问题转交备用引擎');
    await tap('#threadBar [data-go=channels]');await tap('[data-go=default]');await ready();await feature('channels');
    await tap('[data-go=select-custom-1]');await tap('[data-go=lock]');await tap('[data-go=select-custom-1]');
    check(await el('#testService').isVisible() && await el('#fetchModels').isVisible() && (await txt('#useChannel'))==='输入密钥','清除密钥后仍显示测试与拉取入口');
    await tap('#removeService');await tap('#removeService');
    check(await page.evaluate(()=>JSON.parse(Codex.channelList()).length===0 && store.items.some(item=>item.channel==='custom-1')),'删除渠道需要再次确认，不删除本地聊天记录');
    await tap('#workClose');
    await tap('#btnDrawer');await tap('#btnBatch');await page.locator('.share-row').nth(0).tap();await page.locator('.share-row').nth(1).tap();await tap('#moveChats');
    await tap('#createFolder');await el('#folderName').fill('订单计算');await tap('#saveFolder');await visible('#drawer');
    check(await page.locator('.ditem').count()===2 && (await txt('#btnFolders')).includes('订单计算'),'在抽屉批量移动，筛选出目标文件夹');
    await tap('#btnNew2');await ready();await fill('添加到相同分类');await tap('#btnDrawer');
    check(await page.locator('.ditem').count()===3 && await page.evaluate(()=>store.read(state.id).folder==='订单计算'),'抽屉新建对话沿用所选分类');
    await shot('folders');await tap('#btnFolders');await tap('[data-edit="2"]');await el('#folderName').fill('移动开发');await tap('#saveFolder');
    check((await txt('#workBody')).includes('移动开发') && await page.evaluate(()=>store.items.filter(x=>x.folder==='移动开发').length===3),'修改分类名同时更新所属对话');
    await tap('[data-folder="2"]');await tap('.ditem.active [data-more]');await tap('#btnMoveChat');await tap('[data-folder="1"]');
    check(await page.evaluate(()=>store.read(state.id).folder==='') && (await txt('#btnFolders')).includes('未分类'),'管理单条记录可以移回未分类');
    await tap('#btnFolders');await tap('[data-edit="2"]');await tap('#removeFolder');await tap('#removeFolder');await tap('[data-folder="0"]');
    check(await page.evaluate(s=>!store.folders.length && store.read(s.id).sid===s.sid,saved),'删除分类不删除记录或原会话标识');
    await tap('#btnCloseDrawer');
    await page.evaluate(()=>{
      const paint=CanvasRenderingContext2D.prototype.fillText;fixture.drawn=[];
      CanvasRenderingContext2D.prototype.fillText=function(t,...rest){fixture.drawn.push(t);return paint.call(this,t,...rest);};
      ChatCard.open([{role:'assistant',text:'这是长图内容。\n'.repeat(160)+'最后一行'}],true,()=>{});
    });
    await visible('#cardNext');const pageCount=Number((await txt('#cardCount')).split('/')[1]);
    let bounded=pageCount>1;
    for(let i=1;i<=pageCount;i++) {
      bounded=bounded && await page.evaluate(()=>document.querySelector('#cardCanvas canvas').height<=3800);
      if (i!==pageCount) await tap('#cardNext');
    }
    check(bounded && await page.evaluate(()=>fixture.drawn.includes('最后一行')),'多页长图每页高度受限，末尾文字完整保留');
    await tap('#workClose');
    await feature('zip');await tap('[data-go=package]');await visible('.zip-row');
    check(await el('#zipSave').isDisabled() && await page.locator('.zip-row').count()===4,'项目打包页面不预选文件，先展示可审查清单');
    await el('#zipSearch').fill('src/');await tap('#zipAll');await el('#zipSearch').fill('');await shot('pack');
    check(await page.locator('.zip-row input:checked').count()===2 && (await txt('#zipCount')).includes('2 / 4'),'项目打包只选中筛选结果，清空筛选后保留选择');
    await tap('#zipSave');check(await page.evaluate(()=>fixture.exportZip.id==='zip-123' && fixture.exportZip.indices==='0,1'),'保存 ZIP 绑定原生清单和明确勾选的文件编号');
    await tap('#workBack');await tap('[data-go=unpack]');await el('#zipName').fill('../tmp');await tap('#selectZip');
    check(!await page.evaluate(()=>fixture.zip) && !!(await txt('#zipError')),'无效目录不会拉起系统 ZIP 选择器');
    await el('#zipName').fill('示例项目');await tap('#selectZip');await page.evaluate(()=>onNative('file','project_import','{"cancelled":true}'));
    check(!await el('#selectZip').isDisabled() && await el('#zipName').inputValue()==='示例项目','取消系统选择后可继续输入，无需重新填写');
    await tap('#selectZip');await page.evaluate(()=>onNative('file','project_import',JSON.stringify({ok:true,path:'/root/示例项目',files:8,bytes:30000,skipped:1})));
    check((await txt('#workTitle'))==='项目已导入' && await page.evaluate(()=>state.cwd==='/root/新项目' && fixture.zip==='示例项目'),'项目导入完成不擅自切换目录或提交问题');
    await tap('#workClose');
    await feature('permission');await tap('#modeSheetBody [data-mode-val="read-only"]');await ready();
    check(await page.evaluate(()=>fixture.scope.restricted && state.restricted && !state.messages.length && !state.queue.length) &&
      (await txt('#btnMode')).includes('只读'),'切换到只读启动独立会话，固定标明引擎权限');
    await ask('只读检查');await page.evaluate(()=>fixture.emit('acp_permission',{requestId:'deny-always',title:'额外操作'}));
    check(!await el('#permission').isVisible() && await page.evaluate(()=>fixture.grants.at(-1)[1]===false),'只读会话拒绝额外工具授权');
    await feature('engine');check(await el('#runtimeStop').isDisabled(),'本机引擎页禁止停止运行中的连接');
    await tap('#workClose');await done('只读报告');await feature('engine');await shot('engine');
    await tap('#runtimeStop');await el('#runtimeAuto').uncheck();await tap('#workClose');
    await fill('未发送草稿');await page.evaluate(()=>saveCurrent());await page.reload();await visible('#btnRetry');
    check(await page.evaluate(()=>state.restricted && ACP.phase==='stopped' && !fixture.scope && !fixture.prompts.length) && await input()==='未发送草稿',
      '关闭自动启动并重载后仅展示本地对话，禁止静默启动引擎');
    await tap('#btnRetry');await ready();
    check(await page.evaluate(()=>state.sid===fixture.scope.sid && fixture.scope.restricted && !fixture.prompts.length) && await input()==='未发送草稿',
      '手动启动恢复原会话的只读参数，不提交草稿');
    await tap('#btnMode');await tap('#modeSheetBody [data-mode-val="write"]');await tap('#modeConfirmCancel');
    check(await page.evaluate(()=>state.restricted && state.messages.length===2),'从只读切换可写前可取消并保留原会话');
    await tap('#modeSheetBody [data-mode-val="write"]');await tap('#modeConfirmOk');await ready();
    check(await page.evaluate(()=>!fixture.info.restricted && !state.restricted && !state.messages.length),'确认可写权限仅生效于新对话');
    await fill('留在项目中的草稿');
    check(await page.evaluate(()=>{
      if (!saveCurrent())return false;
      const active=state.id, other=store.items.find(x=>x.id!==active && store.read(x.id));
      const old=Storage.prototype.setItem, connection=fixture.scope, cwd=state.cwd;
      let failed=0;
      Storage.prototype.setItem=function(key,value){
        if(key==='codex.chat.v2.index' && JSON.parse(value).active!==active) { failed++;throw new Error('quota'); }
        return old.call(this,key,value);
      };
      try {
        if(!other || newSession('/root'))return false;
        switchChat(other.id);
        return failed===2 && fixture.scope===connection && state.cwd===cwd && state.id===active && store.active===active &&
          document.querySelector('#inp').value==='留在项目中的草稿';
      } finally {Storage.prototype.setItem=old;}
    }),'会话激活失败保留当前引擎、项目和草稿，恢复存储后可以重试');
    await feature('projects');await el('#projectFilter').fill('新项目');
    check((await txt('#projectList')).includes('已收藏') && await page.locator('#projectList [data-project]').count()===1,'最近目录按路径去重、搜索，收藏跨刷新保留');
    await el('#projectFilter').fill('');await shot('projects');
    await tap('#projectList [data-project]:has-text("工作区根目录")');await tap('#projectStart');await hidden('#work');await ready();
    check(await page.evaluate(()=>state.cwd==='/root' && store.items.some(m=>m.cwd==='/root/新项目' && store.read(m.id)?.draft==='留在项目中的草稿')),'项目切换保留旧目录中的草稿，本次进入新目录');
    await action('files');await visible('.file-entry');await tap('.file-entry:has-text("src")');await visible('#fileProject');
    for(const [width,height,floor] of [[640,230,130],[320,260,44]]) {
      await page.setViewportSize({width,height});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(r)));
      check(await el('#fileList').evaluate((list,min)=>list.clientHeight>=min,floor),'键盘弹出仍能浏览子目录 '+width+'×'+height);
    }
    await page.setViewportSize({width:390,height:844});await tap('#fileClose');
    await page.evaluate(()=>Workbench.attach('/root/README.md'));
    check(await el('#btnSend').isEnabled() && (await el('#inp').getAttribute('placeholder')).includes('概述'),'只选文件即可发送，输入框事先显示默认要求');
    await tap('#btnSend');await page.evaluate(()=>Workbench.attach('/root/imports/photo.png',true));await visible('#btnQueue');await tap('#btnQueue');
    await fill('保留另一份草稿');
    await page.evaluate(()=>{Codex.acpPromptImages=()=>{fixture.info.lastError='图片已不存在';return '-1';};fixture.done();});
    await page.waitForFunction(()=>!state.busy && state.messages.at(-1)?.error?.includes('图片已不存在'));
    check(await input()==='保留另一份草稿' && await page.evaluate(()=>fixture.prompts.at(-1).includes('README.md') && state.queue.length===1 &&
      state.queue[0].images[0]==='/root/imports/photo.png' && state.queue[0].text.includes('描述')) && (await txt('#queueBar')).includes('已暂停'),
      '仅图片排队在原生拒绝后暂停并保留该项，未覆盖正在编辑的草稿');
    await tap('#queueBar [data-q=list]');await tap('[data-go=drop-0]');await hidden('#queueBar');await fill('');
    await tapSessionTool(page,'#btnState');await tap('#btnAlerts');
    check(await txt('#alertStatus')==='已关闭' && !await page.evaluate(()=>fixture.alertCalls) && !await el('#alert-enabled').isChecked(),'后台提醒默认关闭，浏览设置不会申请权限');
    await el('#alert-enabled').check();await el('#alert-error').uncheck();await tap('#saveAlerts');
    check((await txt('#alertStatus')).includes('等待系统确认') && await page.evaluate(()=>fixture.alertCalls===1 && !fixture.alerts.error && fixture.alerts.permission && fixture.alerts.done),'保存时才请求系统权限，勾选的类别正确传给主机');
    await page.evaluate(()=>onNative('alert','state',Codex.alertState()));
    check(await txt('#alertStatus')==='系统未允许' && (await txt('#alertHelp')).includes('系统设置'),'拒绝通知授权不误报开启');
    check(!await page.evaluate(()=>fixture.settingsOpened),'未主动点击时不打开系统设置');
    await tap('#alertSettings');
    check(await page.evaluate(()=>fixture.settingsOpened===1 && fixture.alertCalls===1),'仅应用户请求打开自己应用的通知设置，不重复申请授权');
    await page.evaluate(()=>{fixture.alerts.allowed=true;onNative('alert','state',Codex.alertState());});await shot('alerts');
    check(!await el('#alertSettings').isVisible(),'系统已允许后收起授权入口');
    check(await txt('#alertStatus')==='已开启' && !await el('#alert-error').isChecked(),'系统授权回调只更新状态，不改类别偏好');
    await el('#alert-enabled').uncheck();await tap('#saveAlerts');await tap('#workBack');
    check(await txt('#alertSummary')==='已关闭' && await page.evaluate(()=>!fixture.alerts.enabled && fixture.alertCalls===2),'总开关关闭立即回显到设置');
    await tap('#btnSheetDone');
    for(const [width,height] of [[320,568],[360,352],[844,390],[768,1024]]) {
      await page.setViewportSize({width,height});await tap('#btnAdd');
      check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && document.getElementById('actions').scrollWidth<=document.getElementById('actions').clientWidth+1 &&
        document.querySelector('#btnSend').getBoundingClientRect().right<=innerWidth),'附加面板小屏布局 '+width+'×'+height);
      await tap('#actionClose');
    }
    check(!errors.length,'界面无异常且全程未请求网络');
  } catch(e) {
    console.error('Last UI action:',last);
    await shot('failure');throw e;
  } finally { await browser.close(); }
  console.log('ALL PASS',total);
}
if (require.main===module) main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(testRoot,{recursive:true,force:true}));
module.exports={installFixture};
