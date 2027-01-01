#!/usr/bin/env node
/** Offline Chromium checks for the same provider in programming and direct text conversations. */
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const {tapSessionTool} = require('./ui-session');
const {bridgeFixture}=require('./test-ui');
const {installFixture}=require('./test-workbench');
const root=path.resolve(process.env.WEB_ASSETS || path.join(__dirname,'../src/www'));
const origin='https://channels.invalid';
let total=0;
function check(ok,label) {assert.ok(ok,label);total++;console.log('PASS ',label);}
async function main(){
  const browser=await chromium.launch({args:['--disable-gpu','--disable-dev-shm-usage']});
  const errors=[];
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'zh-CN',
    deviceScaleFactor:1.5,reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  // file: storage across reloads is implementation-defined. Give this test a
  // stable origin and serve only the signed app's assets, entirely in process.
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()==='GET' && url.origin===origin && /^\/[a-z-]+\.(?:html|js|css|svg)$/.test(url.pathname))
      return route.fulfill({path:path.join(root,url.pathname.slice(1))});
    errors.push(url.href);
    return route.abort();
  });
  function configuration(){
    Codex.acpEngine=()=>{throw Error('未选择反重力');};
    const info={...JSON.parse(Codex.info()),nativeBack:true};
    Codex.info=()=>JSON.stringify({...info,version:'0.5.2',versionCode:95});
    if(localStorage.getItem('fixture.device')==='fresh'){
      localStorage.clear();
      Codex.info=()=>JSON.stringify({...info,version:'0.5.2',versionCode:95,nativeAbi:'arm64-v8a',libraryAbi:'arm64-v8a',
        ubuntu:false,launcher:true,androidApi:35});
      Object.assign(fixture.info,{closed:true,ready:false,connectionId:'',sessionId:''});
      fixture.starts=0;
      const open=Codex.acpStart;
      Codex.acpStart=()=>{fixture.starts++;return open();};
    }
    if(localStorage.getItem('fixture.device')==='missing'){
      // The old page persists its draft on pagehide. Simulate a first launch after that hook.
      localStorage.clear();
      const problem='当前安装缺少 x86_64 的 PRoot 组件。本机编程需要 ARM64 设备。';
      Codex.info=()=>JSON.stringify({...info,version:'0.5.2',versionCode:95,nativeAbi:'x86_64',libraryAbi:'x86_64',runtimeIssue:problem,
        ubuntu:false,launcher:true,firstFrameMs:42,webReadyMs:390,androidApi:35});
      Object.assign(fixture.info,{closed:true,ready:false,connectionId:'',sessionId:''});
      fixture.unsupported=0;
      Codex.acpStart=()=>{fixture.unsupported++;return 'unsupported';};
    }
  }
  await page.addInitScript([bridgeFixture,installFixture,configuration].map(f=>'('+f.toString()+')();').join(''));
  const el=sel=>page.locator(sel).first();
  let last='';
  const tap=async s=>{last=s;await el(s).tap();};
  const show=sel=>el(sel).waitFor({state:'visible'});
  const text=sel=>el(sel).textContent();
  const ready=()=>page.waitForFunction(()=>ACP.phase==='ready' && !state.resuming);
  const fill=async t=>el('#inp').fill(t);
  const ask=async t=>{await fill(t);await tap('#btnSend');};
  const answer=async t=>{await page.evaluate(t=>{fixture.chunk(t);fixture.done();},t);await show('.assistant .macts');};
  const shot=async name=>{
    if (!process.env.SCREENSHOTS)return;
    await page.waitForFunction(()=>document.getElementById('toast').style.opacity!=='1');
    await page.waitForTimeout(85);
    await page.screenshot({path:path.join(process.env.SCREENSHOTS,'v95-'+name+'.png')});
  };
  const profiles=()=>page.evaluate(()=>JSON.parse(Codex.channelList()));
  const models=['team/fast','team/pro','team/vision','team/large','extra-long-'+('x'.repeat(129)),...Array.from({length:295},(_,i)=>'team/small-'+i)];
  async function verifyReading(){
    await page.evaluate(()=>applyTheme('light'));
    await ask('帮我规划一次周末出行，列出准备清单。');
    const report=['### 周末去湖边','',
      '> 先查天气，预留一小时返程时间。','',
      '| 时间 | 安排 | 用时 |','|:---|:---|---:|','| 09:00 | 沿湖散步 | 1 小时 |',
      '| 10:00 | 野餐和拍照 | 2 小时 |','| 12:00 | 骑行返程 | 45 分钟 |','',
      '#### 出门前','- [x] 确认路线','- [ ] 准备饮用水和防晒用品','- [ ] 给相机充电'].join('\n');
    await answer(report);
    check(await page.locator('.task-item').count()===3 && await page.locator('.task-box:checked:disabled').count()===1 &&
      await page.locator('.table-scroll tbody tr').count()===3 && await el('.mbody blockquote').isVisible() &&
      (await text('#threadBar')).includes('1/12'),'流式回复完成后表格、引用、任务状态和上下文轮数正确');
    await shot('reading');await page.evaluate(()=>applyTheme('dark'));await shot('reading-dark');
    await page.setViewportSize({width:320,height:568});
    await ask('展开路线表');
    const big=['线路|集合时间|出发时间|行程时长|行进方向|到达地点|备注','---|---|---|---|---|---|---',
      'A|08:30|09:00|一小时|向西|湖畔|步行','', '~~~js','const sample = "'+'line'.repeat(55)+'";','~~~',''].join('\n');
    await page.evaluate(s=>fixture.chunk(s),big);
    await show('.assistant:last-child .code pre');
    const getOffsets=()=>page.evaluate(()=>[...document.querySelectorAll('.assistant:last-child .table-scroll,.assistant:last-child .code pre')].map(el=>el.scrollLeft));
    await page.evaluate(()=>document.querySelectorAll('.assistant:last-child .table-scroll,.assistant:last-child .code pre').forEach(el=>el.scrollLeft=52));
    const before=await getOffsets();
    await page.evaluate(()=>fixture.chunk('\n结束。'));
    await page.waitForFunction(()=>document.querySelector('.assistant:last-child .mbody').innerText.includes('结束。'));
    check(before.length===2 && before.every(x=>x>0) && String(before)===String(await getOffsets()) &&
      await page.evaluate(()=>document.querySelector('#feed').scrollWidth<=innerWidth+1),
      '小屏表格和代码块独立横向滚动，追加内容后保持阅读位置');
    await page.evaluate(()=>fixture.done());await shot('table-small');
    await page.setViewportSize({width:390,height:844});
    check(await page.evaluate(()=>store.search('纯聊天').some(x=>x.id===state.id) &&
      store.search('示例服务').some(x=>x.id===state.id) && !store.search('/root').some(x=>x.id===state.id)),
      '可按模式、渠道名搜索纯聊天，不会按无关的工作区路径命中');
  }
  async function verifyAddForm(){
    await tap('#addService');
    await el('#serviceUrl').fill('https://example.com/v1/responses?key=example');
    check(await el('#fixEndpoint').isHidden(),'含额外参数的地址不会显示快捷改写建议');
    await el('#serviceUrl').fill('https://example.com/v1/chat/completions/');
    check(await el('#fixEndpoint').isVisible() && await el('#serviceProtocol').inputValue()==='responses' &&
      !await page.evaluate(()=>fixture.probes.length || fixture.added),'粘贴完整接口只提示可选的根地址与协议，不自动改变配置或联网');
    await shot('endpoint');
    await tap('#fixEndpoint');
    check(await el('#serviceUrl').inputValue()==='https://example.com/v1' && await el('#serviceProtocol').inputValue()==='chat' &&
      await el('#fixEndpoint').isHidden() && !await page.evaluate(()=>fixture.hasDraftKey || fixture.probes.length),
      '确认后一次填好 Chat Completions 协议和根地址，保持待验证');
    await el('#serviceUrl').fill('https://example.com/v1/models');await tap('#fixEndpoint');
    check(await el('#serviceUrl').inputValue()==='https://example.com/v1' && await el('#serviceProtocol').inputValue()==='chat',
      '目录地址只移除 models，不擅自更改接口协议');
    await el('#serviceName').fill('演示渠道');
    for (const [width,height] of [[320,568],[360,352],[844,390]]) {
      await page.setViewportSize({width,height});
      for (const selector of ['#serviceUrl','#serviceProtocol','#serviceModel','#testService','#fetchModels','#serviceName']){
        await el(selector).scrollIntoViewIfNeeded();
        const hit=await el(selector).evaluate(b=>{
          const rect=b.getBoundingClientRect();
          return b.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
        });
        if (!hit) throw Error('渠道表单被遮挡 '+selector+' '+width+'×'+height);
      }
      check(await page.evaluate(()=>document.querySelector('#workBody').scrollWidth<=document.querySelector('#workBody').clientWidth+1 &&
        document.querySelector('#saveService').getBoundingClientRect().bottom<=innerHeight+1),
        '添加渠道各项可触达，保存按钮固定可见 '+width+'×'+height);
      await shot('form-'+width);
    }
    await page.setViewportSize({width:390,height:844});
    await tap('#fetchModels');await show('#serviceQuery');
    await el('#serviceQuery').fill('workspace-1');await tap('#serviceResults button');
    await tap('#testService');await page.waitForFunction(()=>document.querySelector('#serviceStatus').textContent.includes('流式测试通过'));
    await shot('tested');
    await tap('#saveService');await show('#storedModel');await tap('[data-mode=codex]');
    check(await el('#useChannel').isDisabled() && (await text('#modeNote')).includes('PRoot'),'本机运行时缺失只限制编程模式');
    await tap('[data-mode=direct]');await tap('#useChannel');await ready();
    await ask('只发本次确认的内容');await answer('收到');
    check(await page.evaluate(()=>fixture.unsupported===1 && !fixture.commands.length && !fixture.sentChannels.length &&
      fixture.direct.length===1 && !fixture.direct[0].history.turns.length && state.engine==='direct'),
      '无运行时也能配置、测试并使用纯聊天，不重试本机引擎');
    await tap('#threadBar [data-go=channels]');await tap('#addService');
    await el('#serviceUrl').fill('https://example.com/v1/responses');await tap('#fixEndpoint');
    check(await el('#existingChannel').isHidden() && await el('#serviceProtocol').inputValue()==='responses',
      '同地址不同协议不会误报重复服务');
    await el('#serviceProtocol').selectOption('chat');
    await el('#serviceModel').fill('another-model');await tap('#existingChannel');
    check(await el('#storedModel').inputValue()==='another-model' && (await profiles()).length===1 &&
      await page.evaluate(()=>state.channelModel==='workspace-1' && fixture.direct.length===1),'重复服务可直接查看已有渠道并试选新模型，未改变当前对话');
  }
  try {
    await page.goto(origin+'/index.html');await ready();await fill('留在原来的项目');
    await tap('#btnEngine');await shot('engines');await tap('[data-engine=direct]');await show('#addService');
    check((await text('#workTitle')).includes('纯聊天') && !await page.locator('[data-go=default]').count(),'纯聊天列表只展示可用渠道，无需先启动对话');
    await tap('#workBack');await show('#engineChoices');await tap('[data-engine=direct]');
    check(await el('#addService').isVisible(),'从引擎菜单进入后返回原菜单');
    await tap('#addService');
    await el('#serviceUrl').fill('https://example.com/v1');
    await el('#serviceName').fill('示例服务');
    await page.evaluate(models=>{fixture.probeResult={models,truncated:true};},models);
    await tap('#fetchModels');await show('#serviceQuery');
    check(await page.locator('#serviceResults button').count()===300 && (await text('#serviceStatus')).includes('300'),'拉取 300 项目录、显示上限并允许搜索');
    await el('#serviceQuery').fill('team/pro');await tap('#serviceResults button');await tap('#saveService');await show('#useChannel');
    check(await el('[data-mode=direct]').getAttribute('aria-pressed')==='true' && await el('#storedModel').inputValue()==='team/pro'
      && await page.evaluate(()=>!fixture.channelCalls.length && !fixture.direct.length),'从纯聊天入口保存后仍需明确确认，尚未请求回复');
    await shot('provider');
    await tap('#savedCatalog');await el('#serviceQuery').fill('vision');await tap('#serviceResults button');
    await tap('#modelPin');
    check(await el('#modelPin').getAttribute('aria-pressed')==='true' && (await profiles()).length===1 && (await profiles())[0].model==='team/pro',
      '同一渠道收藏别的模型，保留默认模型');
    await tap('#useChannel');await ready();
    check(await page.evaluate(()=>state.engine==='direct' && state.channelModel==='team/vision' && store.channelModel===state.channelModel &&
      !state.messages.length && !fixture.commands.length && !fixture.sentChannels.length && !fixture.direct.length && store.items.length===1),
      '新纯聊天没有传递旧草稿、创建重复渠道或启动项目指令');
    check(await el('#btnTerm').isHidden() && await el('#btnWorkspace').isHidden() && await el('#directIntro').isVisible() &&
      (await text('#engName'))==='纯聊天','纯聊天首页标明模式并隐藏工作区入口');
    await shot('direct');
    await tap('#btnAdd');
    check(!await page.locator('#actionBody [data-go=import],#actionBody [data-go=files],#actionBody [data-go=permission]').count(),
      '纯聊天不显示项目文件、图片和工具权限');
    await tap('#actionClose');await tapSessionTool(page,'#btnTools');
    check(!await page.locator('#allTools [data-go=terminal],#allTools [data-go=changes]').count(),'纯聊天功能页不提供终端和项目操作');
    await tap('#workClose');
    await ask('给我一个简单的写作计划');await answer('先写提纲，再补一条例子。');
    const old=await page.evaluate(()=>({id:state.id,sid:state.sid}));
    check(await page.evaluate(()=>fixture.direct.length===1 && !fixture.direct[0].history.turns.length &&
      fixture.direct[0].history.model==='team/vision' && fixture.direct[0].history.local===state.id &&
      !fixture.commands.length && !fixture.prompts.length),'首条消息绑定选定模型和独立会话，未调用编程桥');
    await ask('没有完成的问题');await page.evaluate(()=>{fixture.chunk('半途的回复');fixture.emit('acp_error','连接中断');});
    await show('.failure');
    await ask('针对提纲展开');
    check(await page.evaluate(()=>{
      const a=fixture.direct[1], b=fixture.direct[2];
      const emit=(kind,payload)=>window.onNative('acp',kind,JSON.stringify(payload),a.connection);
      emit('acp_update',{mobileTurn:a.turn,mobileSequence:2,sessionId:state.sid,
        update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'迟到的分块'}}});
      emit('acp_done',{mobileTurn:a.turn,stopReason:'end_turn'});
      window.onNative('acp','acp_error','迟到的错误',a.connection,a.turn);
      return a.connection===b.connection && state.busy && state.acpMsg?.turnId===b.turn &&
        !state.acpMsg.text && !state.acpMsg.error && !state.acpMsg.sequence && ACP.phase==='ready';
    }),'同一连接上轮迟到的分块、完成和错误不能终止本轮或写入正文');
    await answer('可以分为开头、正文和收尾。');
    check(await page.evaluate(()=>fixture.direct[2].history.turns.length===1 && fixture.direct[2].history.turns[0].q==='给我一个简单的写作计划' &&
      fixture.direct[2].history.turns[0].a==='先写提纲，再补一条例子。'),'下一条只带成功完成的历史问答，排除中断和失败');
    await tap('[data-go=context]');await shot('context');
    check(await page.locator('#contextPreview details').count()===2 && !(await text('#contextPreview')).includes('半途的回复'),
      '发送前可查看将附带的完整上下文');
    await tap('[data-limit="0"]');await tap('#contextSave');
    await ask('只问这一条');await answer('好的。');
    check(await page.evaluate(()=>!fixture.direct.at(-1).history.turns.length && store.read(state.id).historyLimit===0),'选择仅当前消息后停止附带历史并记住偏好');
    await fill('留在原模型的草稿');await tap('#btnModel');
    check(await page.locator('[data-profile-model]').count()===300 && await el('[data-profile-model]').getAttribute('data-profile-model')==='team/vision',
      '添加时拉取的目录可直接选择，当前模型置顶');
    await el('#modelQuery').fill('team/');await tap('[data-pin="team/fast"]');
    check(await el('[data-pin="team/fast"]').getAttribute('aria-pressed')==='true' && await el('#switchProviderModel').isHidden(),
      '点收藏星不触发选中和切换');
    await tap('#pinnedOnly');
    check(await el('#pinnedOnly').getAttribute('aria-pressed')==='true' && await page.locator('[data-profile-model]').count()===2,
      '可用收藏按钮结合关键词过滤列表');
    await tap('#pinnedOnly');
    await el('#modelQuery').fill('收藏');
    check(await page.locator('[data-profile-model]').count()===2,'可筛选收藏的模型');
    await el('#modelQuery').fill('');await shot('catalog');
    await tap('[data-profile-model="team/fast"]');await shot('confirm');
    check((await text('#pickerStatus')).includes('team/fast') && await page.evaluate(()=>state.channelModel==='team/vision'),
      '切换前先确认新模型，仍保留原会话');
    await tap('#modelClose');
    check(await el('#inp').inputValue()==='留在原模型的草稿' && await page.evaluate(()=>state.channelModel==='team/vision'),'取消切换不影响草稿和实际路由');
    await tap('#btnModel');await tap('[data-profile-model="team/fast"]');
    await page.evaluate(()=>{fixture.rejectOpen='busy';});
    await tap('#switchProviderModel');
    check(await page.evaluate(o=>store.active===o.id && state.id===o.id && store.channelModel==='team/vision' &&
      state.channelModel==='team/vision' && state.sid===o.sid && fixture.direct.length===4,old),'原生拒绝切换时保留先前会话、索引及模型');
    await page.evaluate(()=>{fixture.rejectOpen='';});await tap('#switchProviderModel');await ready();
    check(await page.evaluate(o=>!state.messages.length && !state.id && state.sid!==o.sid && state.channelModel==='team/fast' &&
      !state.queue.length && !document.querySelector('#inp').value && store.read(o.id).draft==='留在原模型的草稿' &&
      fixture.channelCalls.at(-1).model==='team/fast' && fixture.direct.length===4,old),'确认后仅新建空对话，不把正文和草稿转发给新模型');
    await ask('新模型首条');await answer('全新对话。');
    check(await page.evaluate(()=>!fixture.direct.at(-1).history.turns.length && fixture.direct.at(-1).history.model==='team/fast' &&
      JSON.parse(Codex.channelList()).length===1),'换模型首条请求没有上一模型的上下文，仍只占一条渠道');
    await tap('#btnDrawer');await tap('[data-chat="'+old.id+'"]');await ready();
    check(await page.evaluate(o=>state.channelModel==='team/vision' && state.id===o.id && state.sid===o.sid && state.historyLimit===0 &&
      fixture.direct.length===5 && document.querySelector('#inp').value==='留在原模型的草稿',old),'恢复原对话时重新绑定原模型、上下文偏好和草稿，不重放');
    check(await page.evaluate(()=>JSON.parse(localStorage.getItem('fixture.profiles')).some(p=>p.id===state.channel && !p.unlocked)),
      '模拟设备重启前仅持久化锁定状态的渠道描述');
    await page.reload();await show('#engineNotice');
    check(await el('#historyNotice').isHidden() && (await text('#engineDetail')).includes('API Key'),'密钥未解锁时只出现一条解锁提示');
    check(await page.evaluate(()=>state.readOnly && !fixture.direct.length && state.channelModel==='team/vision' &&
      !fixture.commands.length && !fixture.prompts.length) && await el('#inp').inputValue()==='留在原模型的草稿','进程重启后密钥已锁定，保留本地正文和草稿');
    await tap('#btnNew');await show('#storedModel');
    check(await page.evaluate(o=>state.id===o.id && state.sid===o.sid && !fixture.direct.length,old),
      '密钥未解锁时点新对话引导解锁，不丢记录或草稿');
    await tap('#workClose');
    await tap('#btnRetry');await show('#storedModel');
    check(await el('#storedModel').inputValue()==='team/vision' && await el('[data-mode=direct]').getAttribute('aria-pressed')==='true',
      '锁定的非默认模型重连仍选择正确的模型和纯聊天模式');
    await tap('#useChannel');await page.waitForFunction(()=>document.querySelector('#useChannel').textContent.includes('重新连接'));
    await tap('#useChannel');await ready();
    check(await page.evaluate(o=>!state.readOnly && state.sid===o.sid && !fixture.direct.length && !fixture.commands.length,old),
      '解锁后手动恢复当前纯聊天，不自动发送');
    await tap('#btnModel');
    check(await el('[data-pin="team/fast"]').getAttribute('aria-pressed')==='true','收藏模型跨重载保留');
    await tap('#modelClose');
    await page.evaluate(()=>{fixture.info.channelModel='team/fast';});
    await tap('#btnSend');
    check(await page.evaluate(()=>state.readOnly && !fixture.direct.length && !fixture.commands.length &&
      document.querySelector('#inp').value==='留在原模型的草稿'),'提交前模型身份改变时阻止发送并保留草稿');
    await page.evaluate(()=>{fixture.info.channelModel='team/vision';fixture.ready();});await ready();
    await page.evaluate(models=>{fixture.probeResult={models};},models);
    await tap('#btnModel');await tap('#refreshProvider');await show('#serviceQuery');
    await tap('#workClose');
    for (const [width,height,theme] of [[320,568,'light'],[360,352,'dark'],[844,390,'light'],[390,844,'dark']]) {
      await page.setViewportSize({width,height});
      await page.evaluate(theme=>applyTheme(theme),theme);
      await tap('#btnModel');
      await el('#modelQuery').fill('long');
      await tap('[data-profile-model^=extra]');
      const ok=await page.evaluate(()=>{
        const el=id=>document.getElementById(id);
        return el('modelPicker').scrollWidth<=el('modelPicker').clientWidth+1 && el('modelList').clientHeight>=46 &&
          el('pickerStatus').scrollHeight<=el('pickerStatus').clientHeight+1 && el('pickerStatus').textContent.includes('保留原对话和草稿') &&
          document.querySelector('.provider-choice.selected b').textContent.length===140 && el('switchProviderModel').textContent==='新建纯聊天' &&
          el('switchProviderModel').getBoundingClientRect().bottom<=innerHeight+1 && el('modelList').scrollWidth<=el('modelList').clientWidth+1;
      });
      check(ok,'140 字符模型 ID 和确认按钮可见，长列表无横溢 '+width+'×'+height);
      await shot('models-'+width);await tap('#modelClose');
    }
    await tap('#btnNew');await ready();
    await ask('暂时限流');await fill('待发的问题');await tap('#btnQueue');
    await page.evaluate(()=>fixture.emit('acp_error','渠道限流或额度不足（429），请稍后再试'));
    await show('[data-q=resume]');
    check(await el('#engineNotice').isHidden() && await page.evaluate(()=>!state.readOnly && ACP.phase==='ready' &&
      !state.busy && state.queue.length===1 && fixture.direct.length===1),'限流后待发暂停，单轮失败不误报整条连接断开');
    await tap('[data-q=resume]');
    check(await page.evaluate(()=>fixture.direct.length===2 && fixture.direct.at(-1).text==='待发的问题' &&
      !fixture.direct.at(-1).history.turns.length && !state.queue.length),'手动继续只发送一次，不带失败的问答');
    await answer('继续成功');
    await ask('检查权限');await fill('保留等待');await tap('#btnQueue');
    await page.evaluate(()=>fixture.emit('acp_error','渠道未授权（401），请重新输入 API Key'));
    await tap('.failure [data-action=login]');await show('#storedModel');
    check((await text('#workTitle'))==='渠道详情','401 能从该条错误直达本渠道');
    await tap('[data-go=unlock]');await page.waitForFunction(()=>state.readOnly && !ACP.connectionId);
    check(await page.evaluate(()=>state.queue.length===1 && fixture.info.closed && fixture.direct.length===3),'更新密钥后断开旧连接，保留队列且不重放');
    await tap('#useChannel');await ready();await show('[data-q=resume]');
    check(await page.evaluate(()=>!state.readOnly && fixture.direct.length===3 && !state.busy),'新密钥确认重连后仍需手动继续队列');
    await tap('[data-q=resume]');await answer('继续成功');
    check(await page.evaluate(()=>fixture.direct.length===4 && fixture.direct.at(-1).history.turns.length===1 &&
      fixture.direct.at(-1).history.turns[0].q==='待发的问题'),'鉴权失败后只带入之前成功的问答');
    await tap('#btnEngine');await tap('[data-engine=codex]');
    check(await el('#engineApply').isVisible() && await page.evaluate(()=>state.engine==='direct'),'从纯聊天切到默认账号前要求确认');
    await tap('#engineClose');await tap('#threadBar [data-go=channels]');await tap('[data-go=select-custom-1]');
    await tap('[data-mode=codex]');
    check((await text('#modeNote')).includes('/root'),'从纯聊天切编程助手前显示将使用的项目目录');
    await tap('#useChannel');await ready();
    check(await page.evaluate(()=>state.engine==='codex' && state.channel==='custom-1' && state.channelModel==='team/vision' &&
      !state.queue.length && !state.messages.length && !fixture.sentChannels.length),'同一服务和模型转编程助手也清空会话且不发送内容');
    await fill('留在编程助手的草稿');
    await page.evaluate(()=>{
      Object.assign(fixture.info,{closed:true,ready:false,startupDiagnostic:'本机引擎启动失败，请检查环境'});
      fixture.emit('acp_error','引擎已断开');
    });
    await show('#btnProviderSetup');await tap('#btnProviderSetup');
    check(await el('[data-mode=direct]').getAttribute('aria-pressed')==='true' && await page.evaluate(()=>state.engine==='codex' &&
      fixture.direct.length===4 && !fixture.commands.length),'自定义编程渠道断开可直达同一渠道纯聊天，确认前不换路由');
    await tap('#useChannel');await ready();
    check(await page.evaluate(()=>state.engine==='direct' && state.channelModel==='team/vision' && !state.messages.length &&
      !document.querySelector('#inp').value && fixture.direct.length===4 && store.items.some(item=>store.read(item.id)?.draft==='留在编程助手的草稿')),
      '切回原模型的纯聊天也不传递编程草稿');
    await verifyReading();
    await page.evaluate(()=>{saveCurrent();localStorage.setItem('fixture.profiles','[]');});
    await page.reload();await show('#engineNotice');
    await tap('#btnNew');await show('#addService');
    check(await page.evaluate(()=>state.readOnly && state.messages.length && !fixture.direct.length && !fixture.commands.length) &&
      (await text('#workTitle')).includes('纯聊天'),'已删除的旧渠道点新对话时引导重选，仍可查看本地记录');
    await page.evaluate(()=>{localStorage.removeItem('fixture.profiles');localStorage.setItem('fixture.device','missing');});
    await page.reload();await show('#btnProviderSetup');await shot('no-runtime');
    check((await text('#engineDetail')).includes('x86_64') && (await text('#btnRetry'))==='详情' &&
      await page.evaluate(()=>fixture.unsupported===1 && !fixture.commands.length && !fixture.direct.length),
      '本机缺组件时显示架构和纯聊天入口，不循环启动或转发');
    await tap('#btnRetry');await show('#runtimeDirect');await shot('diagnostics');
    check(await el('#runtimeStart').isDisabled() && (await text('.engine-list')).includes('42 ms') && (await text('.engine-list')).includes('390 ms') &&
      (await text('.engine-list')).includes('已装原生库架构x86_64'),
      '诊断展示真实接口值，不可用的本机启动按钮禁用');
    await tap('#runtimeDirect');await show('#addService');
    await verifyAddForm();
    await page.evaluate(()=>{localStorage.removeItem('fixture.profiles');localStorage.setItem('fixture.device','fresh');});
    await page.reload();await show('#btnProviderSetup');
    check(await page.evaluate(()=>ACP.phase==='setup' && state.readOnly && !fixture.starts &&
      !fixture.channelCalls.length && !fixture.commands.length),'首次安装在解压 Ubuntu 前让用户选择纯聊天或启动编程');
    await shot('welcome');
    for(const mode of ['dark','light']){
      await page.evaluate(theme=>applyTheme(theme),mode);
      check(await page.evaluate(()=>{
        function light(value){
          const rgb=value.match(/\d+/g).slice(0,3).map(x=>+x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
          return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
        }
        return ['btnProviderSetup','btnRetry'].every((id,i)=>{
          const b=document.getElementById(id), css=getComputedStyle(b);
          const f=light(css.color),g=light(css.backgroundColor);
          return b.textContent===['纯聊天','启动编程'][i] && (Math.max(f,g)+.05)/(Math.min(f,g)+.05)>=4.5;
        });
      }),'首启两种入口文字及颜色对比度可读 '+mode);
    }
    await page.setViewportSize({width:320,height:352});
    check(await page.evaluate(()=>['btnProviderSetup','btnRetry'].every(id=>{
      const button=document.getElementById(id),r=button.getBoundingClientRect();
      return r.width>=94 && r.height>=44 && r.bottom<=innerHeight && button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })),'小屏键盘开启高度下首启的两个选项都可点击');
    await page.setViewportSize({width:390,height:844});
    await tap('#btnNew');await tap('#btnProviderSetup');await show('#addService');
    check(await page.evaluate(()=>!fixture.starts && !fixture.commands.length && !fixture.direct.length) &&
      (await text('#workTitle')).includes('纯聊天'),'首启选择纯聊天只进入渠道列表，不解压 Ubuntu 或发消息');
    await tap('#workClose');await fill('暂存的编程草稿');await tap('#btnRetry');await ready();
    check(await page.evaluate(()=>fixture.starts===1 && !state.readOnly && !fixture.prompts.length &&
      document.getElementById('inp').value==='暂存的编程草稿'),'主动启动编程只发起一次连接，草稿不自动发送');
    check(!errors.length,'纯聊天界面无脚本异常或外部请求');
    console.log('ALL PASS',total);
  } catch (e) {
    console.error('最后操作',last,await page.evaluate(()=>[panel,ACP.phase,state.channel,state.channelModel,state.engine,state.historyLimit]));
    await shot('failed');throw e;
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
