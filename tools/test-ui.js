#!/usr/bin/env node
/** Local Chromium only. Requires playwright and its Chromium shell. No account or Android device needed.
 * Set SCREENSHOTS to a directory for optional, simulated UI captures. */
const { chromium } = require('playwright');
const {tapSessionTool} = require('./ui-session');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
const index = pathToFileURL(path.resolve(process.env.WEB_ASSETS || path.join(__dirname, '../src/www'), 'index.html')).href;
function bridgeFixture() {
  const options = [
    {id:'model', currentValue:'codex-local', options:[{name:'Codex Local',value:'codex-local'},{name:'Codex Test',value:'codex-test'}]},
    {id:'reasoning_effort', currentValue:'medium', options:[{name:'Medium', value:'medium'},{name:'High',value:'high'}]},
  ];
  const env = window.fixture = { prompts:[], commands:[], kills:[], resumes:[], grants:[], fresh:0, options, projects:[], dirs:[],
    configCalls:[], holdConfig:false,
    info:{sessionId:'session-1', cwd:'/root', ready:true, busy:false, auth:'unknown'},
    emit(kind,data) {
      if (kind === 'acp_auth' || kind.endsWith('_error')) env.info.busy = false;
      window.onNative('acp',kind,typeof data === 'string' ? data : JSON.stringify(data),env.info.connectionId);
    },
    ready() {env.emit('acp_ready',{configOptions:options});},
    update(update) {env.emit('acp_update',{ sessionId:env.info.sessionId,update });},
    chunk(text) {env.update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}});},
    done(stopReason='end_turn') {env.info.busy=false;env.emit('acp_done',{stopReason});},
  };
  window.Codex = {
    info:()=>JSON.stringify({version:'0.4.1',versionCode:90,root:'/root',pkg:'com.codexmobile.terminalapp.preview'}),
    prefs:()=>null,
    acpState:()=>JSON.stringify(env.info),
    acpStart:()=>{setTimeout(env.ready,10);return 'starting';},
    acpNewSession:()=>{env.info.sessionId='new-'+(++env.fresh);env.info.cwd='/root';return Codex.acpStart();},
    acpProject:(cwd,sid)=>{
      env.info.cwd=cwd;env.info.sessionId=sid||'project-'+(++env.fresh);env.projects.push([cwd,sid]);
      return Codex.acpStart();
    },
    acpResume:id=>{
      env.resumes.push(id);env.info.sessionId=id;env.info.cwd='/root';
      if(env.failResume) { setTimeout(()=>env.emit('acp_start_error','会话不存在'),15);return 'starting'; }
      return Codex.acpStart();
    },
    acpSetConfig:(id,value)=>{
      env.configCalls.push([id,value]);
      if (!env.holdConfig) setTimeout(()=>{
        options.find(o=>o.id===id).currentValue=value;
        env.emit('acp_config',{configOptions:options});
      },5);
      return 'sent';
    },
    acpPrompt:text=>{env.prompts.push(text);env.info.busy=true;return String(env.prompts.length);},
    acpCancel:()=>{setTimeout(()=>env.done('cancelled'),20);return 'sent';},
    acpPermission:(id,allow)=>{env.grants.push([id,allow]);return true;},
    acpStop:()=>{env.info.busy=false;},
    execIn:(cmd,cwd)=>{env.dirs.push(cwd);return Codex.exec(cmd);},
    exec:cmd=>{
      const id='cmd'+env.commands.push(cmd);
      if (cmd.startsWith('exec /opt/node/bin/node')) {
        const raw=cmd.split("'").at(-2);
        const data=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw),c=>c.charCodeAt(0))));
        const [dir,,query]=data;
        const entries=dir ? [{name:'app.js'},{name:'index.html'},{name:'app.css'}] :
          [{name:'src',dir:true},{name:'tools',dir:true},{name:'docs',dir:true},{name:'README.md'}];
        const filtered=entries.filter(e=>e.name.includes(query));
        const result=dir==='src/app.js' ? {body:'const title = "Codex Mobile";\nconsole.log(title);'} : {entries:filtered,total:filtered.length};
        setTimeout(()=>{onNative(id,'out',JSON.stringify(result));onNative(id,'exit','0');},15);
      }
      return id;
    },
    kill:id=>env.kills.push(id),
  };
}
async function testModelPicker({page, check, el, tap, visible, hidden, text, pause, shot}) {
  const current='#modelList button[data-i].selected';
  const next='#modelList button[data-value="codex-test"]';
  await page.evaluate(()=>{
    const models=fixture.options.find(o=>o.id==='model').options;
    for (let i=1;i<=48;i++) models.push({value:'local/bench-'+i,
      name:i===3?'LongModelName'.repeat(9):'本地模型 '+i,
      description:i===4?'图像理解 <provider-note>示例</provider-note>':'用于离线界面检验'});
    fixture.ready();
  });
  await tap('#btnModel');await visible('#effortRange');
  check(!await el('#modelQuery').isVisible() && await text('#effortLevel')==='中','先显示当前思考强度，不展开模型长列表');
  await tap('#effortModel');await visible('#modelQuery');
  check(!await el('#sheet').isVisible() && await page.locator('#modelPicker select').count()===0 &&
    await page.locator('#modelList button[data-i]').count()===50,'输入栏直接打开页内模型选择器，长列表不调用系统下拉框');
  check(await page.locator(current).count()===1 && await el(current).getAttribute('data-value')==='codex-local' &&
    (await text(current)).includes('Codex Local'),'引擎当前项唯一，显示可读模型名');
  await el(current).evaluate(node=>node.click());
  check(await page.evaluate(()=>fixture.configCalls.length===0),'点击当前项不重复请求');
  await visible('#effortRange');await tap('#effortModel');
  await shot('model-picker');
  for (const [width,height] of [[320,568],[844,390],[360,352]]) {
    await page.setViewportSize({width,height}); await pause();
    const last=el('#modelList [data-value="local/bench-48"]');
    await last.scrollIntoViewIfNeeded();
    check(await last.evaluate(item=>{
      const picker=document.querySelector('#modelPicker'), list=document.querySelector('#modelList');
      const bounds=picker.getBoundingClientRect(), r=item.getBoundingClientRect();
      const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return bounds.left>=-1 && bounds.right<=innerWidth+1 && bounds.top>=-1 && bounds.bottom<=innerHeight+1 &&
        picker.scrollWidth<=picker.clientWidth+1 && list.scrollWidth<=list.clientWidth+1 &&
        document.documentElement.scrollWidth<=innerWidth+1 && item.contains(hit);
    }),'长模型列表能滚到末项，横向不溢出 '+width+'×'+height);
    await el(current).scrollIntoViewIfNeeded();
    await shot('model-picker-'+width+'x'+height);
  }
  await page.setViewportSize({width:390,height:844});await pause();
  await el('#modelQuery').fill('未收录型号');
  check(await page.locator('#modelList button[data-i]').count()===0 && (await text('#modelList')).trim().length>0,
    '搜索无结果有提示，不保留旧的可点击模型');
  await el('#modelQuery').fill('图像理解');
  check(await page.locator('#modelList button[data-i]').count()===1 &&
    await el('#modelList button[data-i]').getAttribute('data-value')==='local/bench-4' &&
    await page.locator('#modelList provider-note').count()===0,'按说明搜索，模型元数据不解析成网页标签');
  await el('#modelQuery').fill('LOCAL/BENCH-48');
  check(await page.locator('#modelList button[data-i]').count()===1 &&
    await el('#modelList button[data-i]').getAttribute('data-value')==='local/bench-48','按模型真实 ID 搜索，不区分大小写');
  await el('#modelQuery').fill('');await visible(current);
  await page.evaluate(()=>{fixture.holdConfig=true;});
  await tap(next);
  await page.evaluate(()=>{
    document.querySelector('#modelList button[data-value="codex-test"]').click();
    document.querySelector('#effortRange').dispatchEvent(new Event('change'));
  });
  check(await page.evaluate(()=>ACP.configPending && JSON.stringify(fixture.configCalls)==='[["model","codex-test"]]' &&
    modelValue('model')==='codex-local' && modelValue('reasoning_effort')==='medium') &&
    await el(current).getAttribute('data-value')==='codex-local','确认前不提前切换，连点及同时更改推理只提交一次');
  await page.evaluate(()=>{fixture.holdConfig=false;fixture.emit('acp_config_error','引擎暂时拒绝切换');});
  await visible('#pickerStatus');await visible(next+':enabled');
  check((await text('#pickerStatus')).includes('引擎暂时拒绝切换') && await el(current).getAttribute('data-value')==='codex-local' &&
    await page.evaluate(()=>!ACP.configPending && modelValue('model')==='codex-local'),'异步失败在面板提示，旧模型不变且允许重试');
  await tap(next);await visible('#effortRange');
  check(await page.evaluate(()=>modelValue('model')==='codex-test' && !ACP.configPending) &&
    await text('#modelLabel')==='Codex Test' && (await el('#effortModel').getAttribute('aria-label')).includes('Codex Test'),
    '引擎确认后更新输入栏和选中态，回到强度调节');
  await el('#effortRange').press('End');
  await page.waitForFunction(()=>!ACP.configPending && modelValue('reasoning_effort')==='high');
  check(await page.evaluate(()=>JSON.stringify(fixture.configCalls)===
    '[["model","codex-test"],["model","codex-test"],["reasoning_effort","high"]]'),'模型重试及推理变更各发送一次正确的配置 ID');
  await tap('#effortModel');await visible(next+'.selected');
  await tap('#modelPrefs');await visible('#sheet');await hidden('#modelPicker');await shot('settings');
  check((await text('#version')).includes('0.4.1 Preview · vc90'),'设置显示预览版编号');
  check((await text('#usageValue')).includes('3,140'),'显示引擎上报的上下文用量');
  check((await text('#modelValue'))==='Codex Test' && /^(high|高)$/i.test(await text('#reasoningValue')),
    '会话设置同步显示已确认的模型和推理强度');
  check(await page.locator('button#modelSelect,button#reasonSelect').count()===2,'设置页模型和推理均改用页内按钮');
  await tap('#modelSelect');await visible(next+'.selected');await tap('#modelPrefs');
  await tap('#reasonSelect');await visible('#effortRange');await tap('#effortModel');await tap('#modelPrefs');
  await el('#theme').selectOption('dark');await tap('#btnSheetDone');await hidden('#sheet');
  await tap('#btnModel');await visible('#effortRange');await tap('#effortModel');await pause();
  check(await page.evaluate(()=>{
    const style=getComputedStyle(document.querySelector('#modelPicker'));
    const rgb=style.backgroundColor.match(/[0-9.]+/g)?.map(Number);
    return document.documentElement.dataset.theme==='dark' && rgb && rgb.slice(0,3).every(c=>c<100) && rgb[3]!==0;
  }) && await el(current).getAttribute('data-value')==='codex-test','深色模型面板沿用深色背景并保留已选项');
  await shot('model-picker-dark');await tap('#modelClose');await hidden('#modelPicker');
  check(await el('#btnSend').isVisible() && !await el('#scrim').isVisible(),'关闭模型面板回到原对话');
}

async function main() {
  const browser = await chromium.launch({args:['--disable-gpu','--disable-dev-shm-usage']});
  const errors = [];
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:1.5,locale:'zh-CN',reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>{errors.push(e.message);console.error('page error',e.message);});
  page.on('request',r=>{if(!r.url().startsWith('file:'))errors.push('external request');});
  await page.addInitScript(bridgeFixture);
  const el = s=>page.locator(s).first();
  const tap = s=>el(s).tap();
  const visible = s=>el(s).waitFor({state:'visible'});
  const hidden = s=>el(s).waitFor({state:'hidden'});
  const value = s=>el(s).inputValue();
  const text = s=>el(s).textContent();
  const pause = async()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  let passed = 0;
  const check = (cond,name)=>{assert.ok(cond,name);passed++;console.log('PASS ',name);};
  const shot = async name=>{
    if (!process.env.SCREENSHOTS) return;
    fs.mkdirSync(process.env.SCREENSHOTS,{recursive:true});
    await pause();await page.screenshot({path:path.join(process.env.SCREENSHOTS,name+'.png')});
  };
  const ready = async()=>page.waitForFunction(()=>document.getElementById('engineStatus').textContent==='就绪');
  try {
    await page.goto(index); await ready(); await pause();
    check(await page.evaluate(()=>{
      const art=$('.studio-art'), rect=art.getBoundingClientRect();
      return art.naturalWidth>0 && rect.height>100 && Math.abs(rect.left+rect.width/2-innerWidth/2)<1 &&
        rect.bottom<=$('#suggests').getBoundingClientRect().top && !$('.chat-art').clientWidth &&
        $('#directIntro').hidden && !$('#suggestList').hidden && $('#suggestList').children.length===3;
    }),'电脑插画居中显示在快速开始上方，保留三条项目起草建议');
    await shot('home');
    for (const [width,height] of [[320,568],[360,640],[390,844],[430,932],[768,1024],[844,390],[360,352]]) {
      await page.setViewportSize({width,height});await pause();
      const layout=await page.evaluate(()=>{
        const r=id=>document.getElementById(id).getBoundingClientRect();
        return r('btnSend').right<=innerWidth && r('btnSend').bottom<=innerHeight && r('inp').width>=200 &&
          r('feed').bottom<=r('composer').top+1 && r('feed').height>60 && document.documentElement.scrollWidth<=innerWidth;
      });
      check(layout,'布局 '+width+'×'+height);
      if(width===320)await shot('compact');
    }
    await page.setViewportSize({width:390,height:844});
    await tap('.sg');
    check((await value('#inp')).includes('入口文件') && !await page.evaluate(()=>fixture.prompts.length),'快捷操作只填入提示，不直接发送');
    await el('#inp').fill('检查我的代码');
    await el('#inp').dispatchEvent('keydown',{key:'Enter',isComposing:true,keyCode:229});
    check(!await page.evaluate(()=>fixture.prompts.length),'中文输入法确认不误发');
    await tap('#btnAdd');await tap('#actionBody [data-go=files]');await visible('.file-entry');await shot('workspace');
    await tap('.file-entry');await visible('.file-entry');
    await el('#fileSearch').fill('.js');
    await page.waitForFunction(()=>document.querySelectorAll('.file-entry').length===1);
    await tap('.file-entry');await visible('#fileText');
    check((await text('#fileText')).includes('console.log'),'目录筛选和只读预览');
    await tap('#fileAttach');await hidden('#files');
    check(await text('#attachedName')==='/root/src/app.js' && await value('#inp')==='检查我的代码','文件引用保留草稿');
    await tap('#btnSend');await visible('.mstat');
    check(await page.evaluate(()=>fixture.prompts.length===1 && fixture.prompts[0].includes('/root/src/app.js') && !fixture.prompts[0].includes('console.log')),'只提交确认后的路径，不上传文件正文');
    await page.evaluate(()=>{
      fixture.emit('acp_permission',{requestId:'first',title:'运行项目测试',command:'npm test',timeoutSeconds:60});
      fixture.emit('acp_permission',{requestId:'second',title:'运行第二条命令',command:'npm run lint',timeoutSeconds:60});
    });
    await visible('#permission');await visible('#btnApprove:enabled');await shot('permission');
    check(await text('#approvalCommand')==='npm test' && await page.evaluate(()=>fixture.grants.length===0),'展示原始命令，等待明确授权');
    await tap('#btnApprove');
    check(await text('#approvalCommand')==='npm run lint' && await el('#btnApprove').isDisabled(),'多项授权逐个处理，防止连点');
    await tap('#btnDeny');await hidden('#permission');
    check(await page.evaluate(()=>JSON.stringify(fixture.grants)==='[["first",true],["second",false]]'),'一次同意不影响后续请求');
    await page.evaluate(()=>{
      fixture.emit('acp_permission',{requestId:'expired',title:'测试请求',command:'npm test',timeoutSeconds:60});
      fixture.emit('acp_permission_clear',{requestId:'expired',reason:'timeout'});
    });
    check(!await el('#permission').isVisible() && await page.evaluate(()=>fixture.grants.length===2),'超时请求关闭，不发送允许');
    await page.evaluate(()=>{
      fixture.chunk('先查看调用位置。');
      fixture.update({sessionUpdate:'tool_call',toolCallId:'a',title:'读取 src/app.js',status:'in_progress'});
      fixture.update({sessionUpdate:'tool_call_update',toolCallId:'a',status:'completed',content:[{type:'text',text:'已读取 132 行，找到 2 处调用。'}]});
      fixture.chunk('### 检查结果\n\n发现一处重复调用。在 `app.js` 里，建议先保存返回值，再更新视图。\n\n```js\nconst data = await load();\nrender(data);\n```\n\n');
      fixture.chunk('这样可以避免同一操作触发两次请求。');
      fixture.update({sessionUpdate:'usage_update',used:3140,size:128000});
      fixture.done();
    });
    await visible('.code'); await visible('.assistant .macts');
    check(await text('.code code')==='const data = await load();\nrender(data);' && (await text('.tool-st'))==='完成','多段回复、代码与工具卡渲染');
    await visible('.step-group:not([open]) > summary .agent-turn-head');
    check(!await el('.tool-h').isVisible() && !await el('.commentary').isVisible() &&
      await el('.step-group .commentary').count()===1,'单次工具调用与阶段说明自动折入身份栏，最终回复仍可见');
    await shot('chat');
    await tap('.step-group summary');await visible('.commentary');
    await tap('.tool-h');await visible('.tool-b');
    check(!await page.evaluate(()=>JSON.stringify(localStorage).includes('已读取 132 行')),'工具详情只保留在内存');
    await testModelPicker({page,check,el,tap,visible,hidden,text,pause,shot});
    if (process.env.SCREENSHOTS) await page.waitForFunction(()=>document.querySelector('#toast').style.opacity!=='1');
    await shot('dark');
    await el('#inp').fill('尚未发送的草稿');await tap('#btnNew');await ready();
    check((await value('#inp'))==='' && await page.evaluate(()=>fixture.fresh===1),'新会话独立初始化');
    await tap('#btnDrawer');await visible('.ditem');await shot('history');
    await el('#sessionSearch').fill('不存在');await visible('.dempty');
    await el('#sessionSearch').fill('代码');await visible('.ditem');
    await tap('.ditem [data-more]');await el('#titleInput').fill('前端检查');await tap('#btnRename');await visible('.ditem');
    check((await text('.ditem')).includes('前端检查'),'搜索并重命名会话');
    await tap('[data-chat]');await ready();await visible('.code');
    check((await value('#inp'))==='尚未发送的草稿' && await page.evaluate(()=>fixture.resumes.join()==='session-1' && fixture.prompts.length===1),'原会话按 ID 续聊，草稿恢复且不重放请求');
    await page.reload();await ready();await visible('.code');
    check(await page.evaluate(()=>document.documentElement.dataset.theme==='dark' && fixture.prompts.length===0) && await value('#inp')==='尚未发送的草稿','重载后恢复主题、消息和草稿');
    await tap('#btnSend');await page.evaluate(()=>fixture.chunk('已生成的部分'));
    await el('#inp').fill('下一条'); await tap('#btnSend');
    await visible('.interrupted');
    check((await text('.interrupted')).includes('已停止') && await value('#inp')==='下一条' && await page.evaluate(()=>fixture.prompts.length===1),'停止生成，保留部分回答和下一条草稿');
    await tap('#btnSend');await page.evaluate(()=>fixture.emit('acp_auth','Codex 未登录，请执行 codex login'));
    await visible('.failure');await tap('#btnRetry');await visible('#tinp');
    check(await value('#tinp')==='codex login --device-auth' && !await page.evaluate(()=>fixture.commands.length),'登录入口仅预填命令，需要明确点击执行');
    await tap('#termRun');await page.evaluate(()=>{onNative('cmd1','out','临时终端信息');onNative('cmd1','exit','0');});
    await ready();
    check(await page.evaluate(()=>fixture.commands.length===1 && fixture.prompts.length===2 && !JSON.stringify(localStorage).includes('临时终端信息')),'终端收尾后不自动重发，不保存终端输出');
    await tap('#btnTermClose');await tap('#btnDrawer');await visible('.ditem');await tap('.ditem [data-more]');
    await tap('#btnDelete');await visible('#deleteDetail');await tap('#btnDelete');await visible('.dempty');
    check(!await page.evaluate(()=>JSON.stringify(localStorage).includes('前端检查')),'删除本地记录需二次确认，删除后正文清除');
    await page.goBack();await hidden('#drawer');
    check(await el('#hero').isVisible(),'返回键先关闭面板');
    await el('#inp').fill('仅保存草稿'); await tap('#btnNew');await ready();
    const before = await page.evaluate(()=>fixture.resumes.length);
    await tap('#btnDrawer');await tap('[data-chat]');await ready();
    check(await value('#inp')==='仅保存草稿' && await page.evaluate(()=>fixture.resumes.length)===before,'无消息草稿直接恢复，不依赖空白会话的远端 ID');
    await tap('#btnSend');await page.evaluate(()=>{fixture.chunk('仍可阅读的正文');fixture.done();});
    await visible('.assistant .macts');await tap('#btnNew');await ready();
    const previousCount = await page.evaluate(()=>{fixture.failResume=true;return fixture.prompts.length;});
    await tap('#btnDrawer');await tap('[data-chat]');await visible('#historyNotice');
    await el('#inp').fill('暂不发出');await el('#inp').press('Enter');
    check(await el('#btnSend').isDisabled() && (await text('.assistant')).includes('仍可阅读的正文') &&
          await page.evaluate(()=>fixture.prompts.length)===previousCount,'恢复失败只读，禁止静默换到其他会话或重发');
    await page.evaluate(()=>{fixture.failResume=false;});await tap('#btnRetry');await ready();
    check(await el('#btnSend').isEnabled() && await value('#inp')==='暂不发出','明确重试后恢复发送，保留草稿');
    await tap('#btnAdd');await tap('#actionBody [data-go=files]');await visible('.file-entry');await tap('.file-entry');await visible('#fileProject');
    await shot('project');await tap('#fileProject');await ready();
    check(await text('#projectTitle')==='src' && await value('#inp')==='' && await page.evaluate(()=>fixture.projects[0].join()==='/root/src,'),'在选定目录新建独立对话');
    await page.reload();await ready();
    check(await text('#projectTitle')==='src' && await page.evaluate(()=>fixture.info.cwd==='/root/src' && !fixture.prompts.length),'尚未发送的空白会话重启后保留所选目录');
    await el('#inp').fill('检查项目目录');await tap('#btnSend');
    await page.evaluate(()=>{fixture.chunk('项目已打开');fixture.done();});await visible('.assistant .macts');
    const projectSid=await page.evaluate(()=>fixture.info.sessionId);
    await tapSessionTool(page,'#btnTerm');await el('#tinp').fill('pwd');await tap('#termRun');
    check(await text('#termRoot')==='/root/src' && await page.evaluate(()=>fixture.dirs.join()==='/root/src' && fixture.commands.at(-1)==='pwd'),'终端继承所选目录');
    await page.evaluate(()=>onNative('cmd'+fixture.commands.length,'exit','0'));await tap('#btnTermClose');
    await tap('#btnAdd');await tap('#actionBody [data-go=files]');await visible('.file-entry');
    check(await text('#filePath')==='/root/src' && !await el('#fileProject').isVisible(),'再次打开浏览器时从当前项目开始');
    await tap('#fileUp');await visible('#fileProject');await tap('#fileProject');await ready();
    check(!await el('#projectTitle').isVisible() && await page.evaluate(()=>fixture.info.cwd==='/root'),'返回根目录后新建会话不继承旧项目');
    await tap('#btnDrawer');await el('#sessionSearch').fill('/root/src');await visible('.ditem');await tap('[data-chat]');await ready();
    check(await page.evaluate(sid=>fixture.projects.at(-1).join()==='/root/src,'+sid,projectSid) && (await text('.assistant')).includes('项目已打开'),'按项目查找并在原目录续聊');
    await page.reload();await ready();
    check(await page.evaluate(sid=>fixture.projects.at(-1).join()==='/root/src,'+sid&&!fixture.prompts.length,projectSid),'重启恢复会话和项目目录，不重发问题');
    await page.evaluate(()=>{fixture.info.queued=1;});await el('#inp').fill('等待中的草稿');await tap('#btnSend');
    check(await page.evaluate(()=>!fixture.prompts.length) && await value('#inp')==='等待中的草稿','原生队列非空时保留草稿并拒绝重复提交');
    await page.evaluate(()=>{fixture.info.queued=0;});
    await page.evaluate(()=>{fixture.info.cwd='/root';});await el('#inp').fill('不应在错误目录执行');await tap('#btnSend');await visible('#engineNotice');
    check(await page.evaluate(()=>!fixture.prompts.length) && await el('#btnSend').isDisabled() && await value('#inp')==='不应在错误目录执行','引擎目录与页面不一致时保留草稿并禁止提交');
    await page.evaluate(()=>{fixture.info.cwd=state.cwd;termExec(LOGIN);newSession('/root/docs');});await ready();
    const terminal=await page.evaluate(()=>{
      const first=fixture.info.sessionId, dir=$('#termRoot').textContent;
      onNative(termJob.id,'out','来自先前目录的输出');onNative(termJob.id,'exit','0');
      return {same:fixture.info.sessionId===first,dir,after:$('#termRoot').textContent,log:$('#tout').textContent};
    });
    check(terminal.same && terminal.dir==='/root/src' && terminal.after==='/root/docs' && terminal.log.includes('以上输出来自 /root/src'),
      '旧终端的登录完成不会重连新会话，输出保留来源目录');
    // Codex 官方备选登录方式：浏览器 OAuth（codex login）与原生 API Key 登录
    await tapSessionTool(page,'#btnTerm');await visible('#termBrowser');
    for (const [w,h] of [[320,568],[390,844]]) {
      await page.setViewportSize({width:w,height:h});await pause();
      check(await page.evaluate(()=>{
        const bar=document.querySelector('.term-actions').getBoundingClientRect();
        return [...document.querySelectorAll('.term-actions button:not([hidden])')].every(b=>{
          const r=b.getBoundingClientRect();
          return b.scrollWidth<=b.clientWidth+1 && r.left>=bar.left-1 && r.right<=bar.right+1;
        });
      }),'终端操作按钮不裁切且完整可见 '+w+'×'+h);
    }
    await page.setViewportSize({width:390,height:844});await pause();
    await tap('#termBrowser');
    check(await page.evaluate(()=>fixture.commands.at(-1)==='codex login'),'浏览器登录按钮执行 codex login');
    const oauthInfo=await page.evaluate(()=>{
      const prev=fixture.info.sessionId;
      onNative(termJob.id,'err','https://auth.openai.com/oauth/authorize?response_type=code&state=abc');
      const link=$('#tout a')?.getAttribute('href')||'';
      onNative(termJob.id,'exit','0');
      return {link,auth:ACP.auth,restarted:fixture.info.sessionId!==prev};
    });
    await ready();
    check(oauthInfo.link==='https://auth.openai.com/oauth/authorize?response_type=code&state=abc' && oauthInfo.auth==='logged_in',
      '浏览器登录渲染 stderr 中的官方 OAuth 链接并在退出 0 后更新登录态');
    await tap('#termLogin');
    await page.evaluate(()=>{onNative(termJob.id,'err','device auth disabled');onNative(termJob.id,'exit','1');});
    check((await text('#tout')).includes('浏览器登录') && (await text('#tout')).includes('API Key 登录'),
      '设备码登录失败时提示团队账号可改用浏览器或 API Key 登录');
    await page.evaluate(()=>{
      fixture.apiLogins=0;
      Codex.codexApiKeyLogin=()=>{fixture.apiLogins++;return 'started';};
    });
    await tap('#termApiKey');
    check(await page.evaluate(()=>fixture.apiLogins===1 && $('#termBrowser').disabled && $('#termApiKey').disabled),
      'API Key 登录调用原生安全弹窗并锁定终端按钮');
    await page.evaluate(()=>{onNative('codex','signin',JSON.stringify({ok:false,method:'api_key',cancelled:true}));});
    check(await page.evaluate(()=>!$('#termApiKey').disabled),'API Key 登录取消后恢复终端按钮');
    await tap('#termApiKey');
    await page.evaluate(()=>{ACP.auth='logged_out';onNative('codex','signin',JSON.stringify({ok:true,method:'api_key'}));});
    await ready();
    check(await page.evaluate(()=>ACP.auth==='logged_in' && !$('#termApiKey').disabled) && (await text('#tout')).includes('API Key 登录成功'),
      'API Key 登录成功后更新登录态并重连');
    await tap('#termApiKey');
    await page.evaluate(()=>{newSession('/root/other');});await ready();
    await page.evaluate(()=>{
      ACP.auth='logged_out';
      onNative('codex','signin',JSON.stringify({ok:true,method:'api_key'}));
    });
    check(await page.evaluate(()=>ACP.auth==='logged_out') && (await text('#tout')).includes('来自其他会话或渠道'),
      '旧会话的 API Key 登录回调不会污染新会话');
    await page.evaluate(()=>{
      state.engine='antigravity'; renderSettings();
    });
    check(await page.evaluate(()=>$('#termBrowser').hidden && $('#termApiKey').hidden),
      '切换反重力引擎后隐藏 Codex 专用登录按钮');
    await page.evaluate(()=>{
      state.engine='codex'; renderSettings();
    });
    if (await el('#btnTermClose').isVisible()) await tap('#btnTermClose');
    // 官方订阅额度查询卡片（Codex + 反重力）
    await page.evaluate(()=>{
      fixture.quotaCalls=[];
      Codex.queryQuota=eng=>{fixture.quotaCalls.push(eng);return 'started';};
      renderSettings();
    });
    await tapSessionTool(page,'#btnState');await visible('#quotaCard');
    await tap('#btnQuota');
    check(await page.evaluate(()=>fixture.quotaCalls.at(-1)==='codex' && $('#btnQuota').disabled),
      '设置页可触发 Codex 官方订阅额度查询并进入加载态');
    await page.evaluate(()=>{
      onNative('quota','result',JSON.stringify({
        ok:true,engine:'codex',plan:'Team',credits:'积分余额 12.5',fetchedAt:Date.now(),
        items:[{label:'5 小时额度',remaining:72,used:28,resetAt:Math.floor(Date.now()/1000)+3600}]
      }));
    });
    check((await text('#quotaPlan'))==='Team' && (await text('#quotaBody')).includes('剩余 72%') && (await text('#quotaBody')).includes('12.5'),
      'Codex 订阅额度展示套餐、剩余百分比与积分');
    await page.evaluate(()=>{state.engine='antigravity';renderSettings();});
    await tap('#btnQuota');
    check(await page.evaluate(()=>fixture.quotaCalls.at(-1)==='antigravity'),
      '切反重力引擎后可查询反重力官方额度');
    await page.evaluate(()=>{
      onNative('quota','result',JSON.stringify({
        ok:true,engine:'antigravity',plan:'Pro',fetchedAt:Date.now(),
        items:[{label:'Gemini Pro',remaining:85,used:15}]
      }));
    });
    check((await text('#quotaPlan'))==='Pro' && (await text('#quotaBody')).includes('Gemini Pro') && (await text('#quotaBody')).includes('剩余 85%'),
      '反重力额度展示模型名称与剩余比例');
    await page.evaluate(()=>{state.engine='codex';renderSettings();});
    await tap('#btnSheetDone');
    // 首次安装 Ubuntu 百分比环形进度动效
    await page.evaluate(()=>{onNative('acp','acp_install',JSON.stringify({percent:42,step:'正在解压 Ubuntu 24.04 运行环境…',done:false}),ACP.connectionId);});
    await visible('#installOverlay');
    check((await text('#installPct'))==='42%' && (await text('#installStep')).includes('Ubuntu 24.04'),
      '首次安装运行时展示百分比环形进度与阶段提示');
    await page.evaluate(()=>{onNative('acp','acp_ready',JSON.stringify({engine:'codex',configOptions:fixture.options}),ACP.connectionId);});
    await hidden('#installOverlay');
    check(true,'引擎就绪后自动收起安装进度覆盖层');
    await page.evaluate(()=>{
      for(let i=0;i<270;i++)state.messages.push({role:i%2?'assistant':'user',text:'定位测试-'+i+'-编号'});
      render();saveCurrent();
    });
    await tap('#btnDrawer');await el('#sessionSearch').fill('定位测试-222-编号');await tap('[data-chat]');await visible('.located');
    check((await text('.located')).includes('定位测试-222-编号'),'从长对话的裁剪缓存检索，返回完整页面定位准确');
    await tap('#btnDrawer');await el('#sessionSearch').fill('定位测试-3-编号');await tap('[data-chat]');
    await visible('.located:has-text("定位测试-3-编号")');
    check(await page.evaluate(()=>state.messages.length===270 && store.read(state.id).messages.length===240),'仍在屏幕的早期内容超过缓存限制也能查到');
    check(!errors.length,'无页面异常或外部资源请求');
    if (process.env.WEB_DEMO) {
      const demo = await browser.newPage({viewport:{width:360,height:740},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
      demo.on('pageerror',err=>errors.push(err.message));
      demo.on('request',r=>{if(!/^(file:|data:|blob:)/.test(r.url()))errors.push('external request');});
      demo.setDefaultTimeout(6000);
      await demo.goto(pathToFileURL(path.resolve(process.env.WEB_DEMO)).href);
      check(await demo.evaluate(()=>$('.studio-art').src.startsWith('data:image/svg+xml;base64,') &&
        $('.studio-art').naturalWidth>0 && !!$('.studio-art').clientWidth),'离线演示内嵌首页电脑插画');
      await demo.locator('.sg').nth(2).tap();await demo.tap('#btnSend');await demo.waitForSelector('#btnApprove:enabled');
      await demo.tap('#btnApprove');await demo.waitForSelector('.assistant .macts');
      check((await demo.locator('pre code').first().textContent()).includes('reduce'),'离线演示从快捷操作到授权、流式完成');
      await demo.tap('.step-group summary');
      await demo.tap('.activity [data-action=tool]');
      await demo.waitForSelector('.activity .tool:has(.tool-h[aria-expanded=true]) .tool-b:not([hidden])');
      check((await demo.textContent('.activity')).includes('预期 0') && (await demo.textContent('.activity')).includes('未执行命令'),'示例授权后可展开结果，明确没有运行命令');
      await demo.tap('.assistant [data-action=share]');await demo.tap('#pickAll');await demo.tap('#shareNext');
      async function download(selector){
        const [file]=await Promise.all([demo.waitForEvent('download'),demo.tap(selector)]);
        const data=fs.readFileSync(await file.path());await file.delete();return data;
      }
      await demo.tap('[data-kind=html]');
      const webpage=(await download('#saveShare')).toString('utf8');
      check(webpage.includes('DOCTYPE'.toLowerCase()) && webpage.includes('undefined') && !webpage.includes('<script') && !webpage.includes('npm test'),
        '演示导出独立网页，无脚本或授权卡内容');
      await demo.tap('#makeCard');await demo.tap('#cardThemes [data-tone="2"]');
      const card=await download('#cardSave');
      check(card.toString('ascii',1,4)==='PNG' && card.readUInt32BE(16)===960,'演示浏览器实际下载长图文件');
      await demo.tap('#workBack');await demo.tap('[data-kind=json]');
      const replay=(await download('#saveShare')).toString('utf8');
      check(JSON.parse(replay).messages.length===2 && !replay.includes('toolCallId'),'演示下载的回放只包含两个已选消息');
      await demo.tap('#workClose');await demo.fill('#inp','/replay');await demo.press('#inp','Enter');
      await demo.fill('#replayPaste',replay);await demo.tap('#readReplay');await demo.tap('#replayFull');
      check((await demo.locator('.replay-message:visible').count())===2 && await demo.locator('#replayPosition').textContent()==='2 / 2',
        '演示从斜线指令进入回放，重新导入刚下载的内容');
      await demo.tap('#workClose');await tapSessionTool(demo,'#btnTools');await demo.tap('#allTools [data-go="changes"]');
      await demo.tap('.change-row:has-text("src/app.js")');await demo.waitForSelector('#patchView .add');
      check((await demo.textContent('#patchView')).includes('if (!items.length) return;'),'演示可查看未暂存差异');
      await demo.tap('#changeOpen');await demo.tap('[data-file=edit]');
      const original=await demo.inputValue('#sourceEdit');
      await demo.fill('#sourceEdit',original.replace('  if (!items.length) return;\n',''));await demo.tap('#editSave');await demo.waitForSelector('#fileText');
      check(!(await demo.textContent('#fileText')).includes('if (!items.length) return;'),'演示编辑、保存并回读示例源文件');
      await demo.tap('#fileClose');await tapSessionTool(demo,'#btnTools');await demo.tap('#allTools [data-go="changes"]');await demo.waitForSelector('.change-row');
      check(await demo.locator('.change-row').count()===1 && (await demo.textContent('.change-row')).includes('test/app.test.js'),'演示恢复文件后差异列表同步更新');
      await demo.tap('#gitHistory');await demo.waitForSelector('#historyList [data-go]');
      await demo.locator('#historyList [data-go]').first().tap();await demo.tap('#commitFiles [data-change]');await demo.waitForSelector('#patchView .add');
      check((await demo.textContent('#patchView')).includes('item.amount, 0') && !(await demo.textContent('#patchView')).includes('if (!items.length)'), '演示编辑不会改写提交记录与历史差异');
      await demo.tap('#workBack');await demo.tap('#workBack');await demo.tap('#gitBranches');await demo.tap('#branchList [data-go]:has-text("main")');await demo.waitForSelector('#historyList [data-go]');
      check((await demo.textContent('#changesBranch')).includes('main') && await demo.locator('#historyList [data-go]').count()===2,'演示分支有独立历史');
      await demo.tap('#workClose');
      await demo.tap('#btnAdd');await demo.tap('#actionBody [data-go=files]');await demo.locator('.file-entry').first().tap();await demo.locator('.file-entry').first().tap();
      await demo.waitForSelector('#fileText');
      check((await demo.locator('#fileText').textContent()).includes('export function total'),'离线演示使用内置示例文件');
      await demo.tap('#fileUp');await demo.tap('#fileProject');await demo.waitForSelector('#workspaceName:has-text("src")');
      check((await demo.locator('#workspaceName').textContent())==='src' && !await demo.isVisible('#projectTitle'),
        '演示可以在示例文件夹新建会话，空白对话只在输入框上方显示项目名');
      await demo.tap('#btnWorkspace');await demo.tap('#projectList [data-favorite]');await demo.tap('#projectList [data-project]:has-text("工作区根目录")');await demo.tap('#projectStart');await demo.waitForSelector('#work',{state:'hidden'});
      check(await demo.evaluate(()=>state.cwd==='/root'),'离线演示也能收藏并切换项目');
      if (await demo.isHidden('#suggestList')) await demo.tap('#suggestToggle');
      await demo.locator('.sg').nth(2).tap();await demo.tap('#btnSend');await demo.tap('#btnApprove:enabled');
      await demo.waitForSelector('.assistant .macts');
      check((await demo.textContent('.assistant')).includes('已移除提前返回'),'修正示例文件后再次检查，回复反映当前文件内容');
      await demo.fill('#inp','请运行测试');await demo.tap('#btnSend');await demo.tap('#btnDeny:enabled');
      await demo.waitForSelector('.assistant:has-text("你拒绝了这次示例操作")');
      check(await demo.locator('.activity').count()===1,'拒绝授权不生成额外工具结果');
      await demo.waitForFunction(()=>!state.busy);
      await demo.setViewportSize({width:320,height:568});
      check(await demo.evaluate(()=>{
        const top=document.querySelector('.top'),brand=document.querySelector('#btnEngine');
        return top.scrollWidth<=top.clientWidth+1 && brand.scrollWidth<=brand.clientWidth+1 &&
          brand.ariaLabel.includes('Antigravity') && !!document.querySelector('.demo-tag').clientWidth;
      }),'320 像素宽的演示页保留双引擎入口与离线标记');
      await demo.fill('#inp','仅在 Codex 保留的草稿');
      await demo.tap('#btnEngine');await demo.tap('#engineChoices [data-engine=antigravity]');
      await demo.waitForFunction(()=>state.engine==='antigravity' && ACP.phase==='ready');
      check(!await demo.inputValue('#inp') && await demo.evaluate(()=>modelValue('model')==='demo-a'),
        '演示切换至反重力后使用单独的示例模型和空白对话');
      await demo.tap('#btnModel');await demo.tap('#effortModel');await demo.fill('#modelQuery','示例 b');
      await demo.tap('#modelList [data-value=demo-b]');await demo.waitForFunction(()=>modelValue('model')==='demo-b');
      await demo.evaluate(()=>{const r=document.querySelector('#effortRange');r.value=r.max;r.dispatchEvent(new Event('input',{bubbles:true}));r.dispatchEvent(new Event('change',{bubbles:true}));});
      await demo.waitForFunction(()=>modelValue('reasoning_effort')==='high');
      await demo.keyboard.press('Escape');await demo.waitForSelector('#modelPicker',{state:'hidden'});
      check(await demo.textContent('#modelLabel')==='反重力示例 B','演示按名称搜索模型并切换推理档位');
      await demo.fill('#inp','读懂项目');await demo.tap('#btnSend');await demo.waitForSelector('.assistant .macts');
      check(await demo.evaluate(()=>state.messages.at(-1).engine==='antigravity' && state.messages.at(-1).text.includes('订单金额计算器')),
        '反重力示例回合展示内置回答');
      await demo.tap('#btnEngine');await demo.tap('#engineChoices [data-engine=codex]');
      await demo.waitForFunction(()=>state.engine==='codex' && ACP.phase==='ready');
      check(await demo.evaluate(()=>!state.messages.length && modelValue('model')==='演示模型' && store.items.some(x=>store.read(x.id)?.draft==='仅在 Codex 保留的草稿')),
        '切回 Codex 仍有原草稿，没有带入反重力示例内容');
      await demo.tap('#btnEngine');await demo.tap('#engineChoices [data-engine=direct]');
      await demo.tap('[data-go=select-offline-example]');
      check(!await demo.locator('#addService, #removeService, [data-go=unlock]').count() &&
        (await demo.textContent('#serviceHint')).includes('离线模拟'),'离线示例不会索取渠道密钥或接入真实服务');
      await demo.tap('#fetchModels');await demo.waitForSelector('#serviceQuery');
      await demo.fill('#serviceQuery','planner');await demo.tap('#serviceResults button');
      await demo.tap('#testService');await demo.waitForFunction(()=>document.querySelector('#serviceStatus').textContent.includes('流式测试通过'));
      check((await demo.inputValue('#storedModel'))==='demo/planner' && (await demo.textContent('#serviceStatus')).includes('离线模拟'),
        '离线拉取和测试选定模型，成功提示明确是模拟结果');
      await demo.tap('#useChannel');await demo.waitForFunction(()=>state.engine==='direct' && ACP.phase==='ready');
      check(await demo.evaluate(()=>$('.chat-art').naturalWidth>0 && !!$('.chat-art').clientWidth && !$('.studio-art').clientWidth &&
        $('#suggests').hidden && $('#recentTasks').hidden &&
        !state.messages.length && state.channelModel==='demo/planner'),'纯聊天展示独立插画和当前渠道模型');
      await demo.tap('[data-sample]');await demo.tap('#btnSend');await demo.waitForSelector('.assistant .macts');
      check(await demo.locator('.table-scroll tbody tr').count()===3 && await demo.locator('.task-item.done').count()===1 &&
        (await demo.textContent('.mbody blockquote')).includes('0 轮历史') && !await demo.locator('.tool').count(),
        '演示流式绘制表格、引用和任务列表，无项目工具');
      await demo.tap('#btnModel');await demo.tap('[data-profile-model="demo/tutor"]');await demo.tap('#switchProviderModel');
      check(await demo.evaluate(()=>state.engine==='direct' && state.channelModel==='demo/tutor' && !state.messages.length),
        '演示切换纯聊天模型后新建空白对话');
      await demo.close();
      const steps = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
      steps.on('pageerror',err=>errors.push(err.message));
      steps.on('request',r=>{if(!/^(file:|data:|blob:)/.test(r.url()))errors.push('external request');});
      await steps.goto(pathToFileURL(path.resolve(process.env.WEB_DEMO)).href);
      await steps.waitForFunction(()=>window.__cmReady && ACP.phase==='ready');
      await steps.locator('#suggestList .sg').nth(1).tap();
      await steps.tap('#btnSend');
      await steps.waitForSelector('.step-group:not([open]) .agent-turn-head');
      check(await steps.evaluate(()=>document.querySelectorAll('.step-group .activity').length===2 &&
        !!document.querySelector('.step-group .moss-thought') && !document.querySelector('.turn-bars') &&
        document.querySelector('.assistant .mbody').textContent.includes('空订单')),
        '离线检查改动将星芒思考和两次读取收进一行，保留回复');
      await steps.tap('.step-group summary');
      await steps.waitForSelector('.step-group[open] .activity .tool-h');
      check(await steps.locator('.step-group[open] .moss-thought').isVisible(),'点标题可回看完整示例过程');
      check(!errors.length,'演示未加载外部资源或发起网络请求');
      await steps.close();
    }
    console.log('ALL PASS',passed);
  } catch (e) { await shot('failure'); throw e; }
  finally { await browser.close(); }
}
module.exports={bridgeFixture};
if (require.main===module) main().catch(e=>{ console.error(e); process.exitCode=1; });
