#!/usr/bin/env node
/** Run only via test-offline.py --browser, with an isolated HOME and a local fixture provider.
 * The routed request stands in for WebView's synchronous @JavascriptInterface calls. No HTTP server is opened. */
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const {setTimeout: delay} = require('node:timers/promises');
const assets = process.env.WEB_ASSETS || path.resolve(__dirname,'../src/www');
const base = 'http://127.0.0.1:8188'; // Requests are fulfilled or rejected inside Playwright.
function install(root) {
  function call(method,args={}) {
    const req=new XMLHttpRequest();req.open('POST','/call',false);
    req.send(JSON.stringify({method,...args}));
    if (req.status!==200) throw Error('fixture refused '+method);
    return JSON.parse(req.responseText).value;
  }
  window.Codex = {
    prefs:()=>null, info:()=>JSON.stringify({version:'offline',root}),
    acpStart:()=>call('acpStart'), acpState:()=>call('acpState'),
    acpPrompt:()=>call('unexpectedLegacyPrompt'), acpStop:()=>call('unexpectedStop'),
    acpPromptFor:(connection,local,turn,text)=>call('acpPromptFor',{connection,local,turn,text}),
    acpPromptImages:(connection,local,turn,text,paths)=>call('acpPromptImages',{connection,local,turn,text,paths}),
    acpReply:(connection,local,turn)=>call('acpReply',{connection,local,turn}),
    acpConfigure:(connection,name,value)=>call('acpConfigure',{connection,name,value}), acpCancel:()=>call('acpCancel'),
    channelList:()=>call('channelList'),
    unlockChannel:channelId=>{
      const status=call('unlockChannel',{channelId});
      if(status==='started')setTimeout(()=>onNative('channel','saved',JSON.stringify({id:channelId,unlock:true})),20);
      return status;
    },
    openChannel:(cwd,sessionId,channelId,model,restricted,engine)=>call('openChannel',{cwd,sessionId,channelId,model,restricted,engine}),
    directPrompt:(connection,local,turn,text,history)=>call('directPrompt',{connection,local,turn,text,history}),
  };
}
async function test() {
  let agent,closed,responses;
  function startJvm(mode) {
    agent=spawn(process.argv[2],['-cp',process.argv[3],'com.codexmobile.terminalapp.OfflineSessionTest',mode],
      {stdio:['pipe','pipe','inherit']});
    closed=once(agent,'close');
    responses=createInterface({input:agent.stdout})[Symbol.asyncIterator]();
  }
  startJvm('--browser');
  const calls=[], errors=[];
  async function call(method,params={}) {
    calls.push(method);
    agent.stdin.write(JSON.stringify({...params,method})+'\n');
    const line=await responses.next();
    if (line.done) throw Error('JVM closed during '+method);
    return JSON.parse(line.value).value;
  }
  let browser;
  try {
    browser=await chromium.launch({args:['--disable-gpu','--disable-dev-shm-usage']});
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*', async route=>{
      const r=route.request(), url=new URL(r.url());
      if (url.origin===base && url.pathname==='/call' && r.method()==='POST') {
        const params=JSON.parse(r.postData());
        try { return await route.fulfill({json:{value:await call(params.method,params)}}); }
        catch(e) { errors.push(String(e));return route.fulfill({status:500}); }
      }
      if (url.origin===base && /^\/(index\.html|(?:app|workbench|picker|hive|vscreen|mcp|ssh|plugins)\.(js|css)|conversation\.js|workspace\.js|project\.js|library\.js|art\.js|motion\.css|(?:studio|chat)\.svg)$/.test(url.pathname)) {
        return route.fulfill({path:path.join(assets,url.pathname.slice(1))});
      }
      errors.push(url.href);return route.abort();
    });
    await page.addInitScript(install,process.cwd());
    const state=async()=>JSON.parse(await call('acpState'));
    const flush=async()=>page.evaluate(batch=>{
      for (const [kind,data,connection] of batch) window.onNative('acp',kind,data,connection);
    },await call('poll'));
    const until=async test=>{
      const start=Date.now();
      while(!await test()) {
        if(errors.length) throw Error(errors.join('\n'));
        if(Date.now()-start>25000) throw Error('timeout '+String(test)+' '+JSON.stringify(await state()));
        await delay(30);
      }
    };
    const check=(condition,label)=>{assert.ok(condition,label);console.log('PASS  '+label);};
    const count=method=>calls.filter(c=>c===method).length;
    await page.goto(base+'/index.html');
    await page.fill('#inp','页面等待测试');await page.tap('#btnSend');
    const queued=await state();
    check(queued.queued===1 && !queued.sessionId && queued.localId && queued.connectionId,'浏览器把首条问题交给 JVM 排队，尚未建立引擎会话');
    await page.fill('#inp','重载后继续');await page.evaluate(()=>saveCurrent());
    await page.reload();
    check((await state()).queued===1 && await page.inputValue('#inp')==='重载后继续' && count('acpPromptFor')===1,
      '排队时重载仍保留原请求和下一条草稿');
    await call('boot');
    await until(()=>fs.existsSync('web-received'));
    const active=await state();
    check(active.busy && active.sessionId && active.localId===queued.localId && active.queued===0,'模型收到排队的问题，原生回合已接管');
    // Drop callbacks sent to the old WebView during recreation, including the first acp_ready.
    await call('poll');await page.reload();await flush();
    check(await page.evaluate(sid=>state.busy && state.sid===sid && state.messages.length===2 && !state.readOnly,active.sessionId)
      && count('acpPromptFor')===1 && !count('unexpectedStop'),'首个就绪事件丢失仍能接回活动回合，不误停或重发');
    await page.tap('#btnSend');
    await until(async()=>{await flush();return page.isVisible('.interrupted');});
    const stopped=await state();
    check(!stopped.busy && stopped.ready && stopped.auth==='unknown' && count('acpCancel')===1 &&
      (await page.textContent('.interrupted')).includes('已停止'),'界面收到实际引擎的取消确认，保留会话且登录状态未知');
    await page.tap('#btnModel');await page.waitForSelector('#modelPicker');
    if (await page.isVisible('#effortModel')) await page.tap('#effortModel');
    const alternative=page.locator('#modelList button[data-i][data-value]:not(.selected):enabled').first();
    const different=await alternative.getAttribute('data-value');
    assert.ok(different && different!==await page.evaluate(()=>modelValue('model')));
    await alternative.tap();
    await until(async()=>{
      await flush();
      return page.evaluate(id=>!ACP.configPending && modelValue('model')===id,different);
    });
    const label=await page.evaluate(id=>{
      const option=ACP.options.find(o=>o.id==='model').options.find(o=>o.value===id);
      return option.name || option.value;
    },different);
    check(count('acpConfigure')===1 && await page.textContent('#modelValue')===label &&
      await page.textContent('#modelLabel')===label,'浏览器选择的模型 ID 经过 Java 写入，面板、设置与输入栏同步显示引擎确认的模型');
    if (await page.isVisible('#effortModel')) await page.tap('#effortModel');
    check(await page.getAttribute('#modelList button.selected','data-value')===different,'模型列表选中引擎确认的新值');
    await page.tap('#modelClose');await page.tap('#btnSend');
    await until(async()=>{await flush();return page.evaluate(()=>!state.busy);});
    await page.waitForFunction(()=>document.querySelectorAll('.assistant .mbody')[1]?.textContent==='收到');
    check(count('acpPromptFor')===2 && (await state()).sessionId===active.sessionId &&
      await page.evaluate(()=>state.messages.length===4 && state.messages[2].text==='重载后继续'),
      '停止后手动发送草稿，真实引擎在同一会话返回本地模拟回复');
    await page.fill('#inp','回复送达前刷新');await page.tap('#btnSend');
    await until(async()=>!(await state()).busy);
    await call('poll'); // The old WebView did not get the final chunks or its done event.
    await page.reload();await flush();
    check(count('acpPromptFor')===3 && await page.evaluate(()=>!state.busy && state.messages.length===6 &&
      state.messages.at(-1).text==='收到' && !state.messages.at(-1).interrupted),
      '引擎已答完而页面未收到事件时能补回最终回复，不重发问题');
    await page.fill('#inp','检查下一轮边界');await page.tap('#btnSend');
    await page.evaluate(()=>{
      window.onNative('acp','acp_done',JSON.stringify({mobileTurn:'stale',stopReason:'end_turn'}),ACP.connectionId);
      window.onNative('acp','acp_update',JSON.stringify({mobileTurn:'stale',mobileSequence:1,
        update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'迟到的旧回复'}}}),ACP.connectionId);
    });
    check(await page.evaluate(()=>state.busy && state.acpMsg.text===''),'旧回合的迟到事件不能改写或结束新问题');
    await until(async()=>!(await state()).busy);
    const batch=await call('poll');
    await page.evaluate(events=>{
      for (const [kind,data,connection] of events) {
        window.onNative('acp',kind,data,connection);
        if (kind==='acp_update') window.onNative('acp',kind,data,connection);
      }
    },batch);
    check(await page.evaluate(()=>!state.busy && state.messages.at(-1).text==='收到'),'重复投递相同序号的回复分块仍然只显示一次');
    await page.fill('#inp','队列第一次');await page.tap('#btnSend');
    await page.fill('#inp','队列第二次');await page.tap('#btnQueue');
    check(count('acpPromptFor')===5 && await page.evaluate(()=>state.queue.length===1),'上一轮还未收尾，追问只在页面队列中等待');
    await page.fill('#inp','另存的草稿');
    await until(async()=>{ await flush();return page.evaluate(()=>!state.busy && !state.queue.length); });
    check(count('acpPromptFor')===6 && await page.inputValue('#inp')==='另存的草稿' &&
      await page.evaluate(()=>state.messages.at(-2).text==='队列第二次' && state.messages.at(-1).text==='收到'),
      '原生层确认收尾才发送下一条，始终保留正在输入的草稿');
    assert.deepEqual(errors,[]);
    check(!count('unexpectedStop')&&!count('unexpectedLegacyPrompt'),'整条链路未回退、未切换会话、未加载外部网页');

    // ---- v93: 纯聊天 浏览器 -> JVM 的离线端到端（同一本地测试渠道） ----
    const beforeAcpStart=count('acpStart'), beforeAcpPrompt=count('acpPromptFor');
    await page.tap('#btnEngine');
    await page.waitForSelector('#engineChoices button[data-engine="direct"]:not([hidden])');
    await page.tap('#engineChoices button[data-engine="direct"]');
    await page.waitForSelector('#providerList button[data-go="select-local"]');
    await page.tap('#providerList button[data-go="select-local"]');
    await page.waitForSelector('#channelModes button[data-mode="direct"]');
    check(await page.getAttribute('#channelModes button[data-mode="direct"]','aria-pressed')==='true',
      '界面显式选中同一测试渠道的纯聊天模式');
    await page.tap('#useChannel');
    await until(async()=>{await flush();return page.evaluate(()=>state.engine==='direct'&&ACP.phase==='ready');});
    const directReady=await state();
    check(directReady.engine==='direct' && directReady.ready && directReady.closed===false &&
      directReady.serviceActive===false && count('acpStart')===beforeAcpStart && count('acpPromptFor')===beforeAcpPrompt,
      '纯聊天经 openChannel 就绪：不启动引擎，不申请运行时');

    await page.fill('#inp','你好'); await page.tap('#btnSend');
    await until(async()=>{await flush(); return page.evaluate(()=>!state.busy && state.messages.length===2 && state.messages.at(-1).text==='收到');});
    check(count('directPrompt')===1 && await page.evaluate(()=>state.messages.at(-2).text==='你好' &&
      state.messages.at(-1).engine==='direct'), '浏览器纯聊天第一次问答只显示正文');
    await page.fill('#inp','继续'); await page.tap('#btnSend');
    await until(async()=>{await flush(); return page.evaluate(()=>!state.busy && state.messages.length===4 && state.messages.at(-1).text==='收到');});
    check(count('directPrompt')===2, '浏览器纯聊天第二次问答携带完整上下文');

    const keep=await page.evaluate(()=>({id:state.id,sid:state.sid,channel:state.channel,channelModel:state.channelModel,n:state.messages.length}));
    await page.reload();
    await until(async()=>{await flush(); return page.evaluate(k=>state.engine==='direct' && state.id===k.id && state.sid===k.sid &&
      state.channel===k.channel && state.channelModel===k.channelModel && state.messages.length===k.n &&
      state.messages.at(-1).text==='收到' && ACP.phase==='ready',keep);});
    check(count('directPrompt')===2, '刷新后恢复同一纯聊天会话与正文，未重发');

    await page.fill('#inp','浏览器暂停'); await page.tap('#btnSend');
    await until(async()=>{await flush(); return page.evaluate(()=>state.busy && state.messages.at(-1).text==='收');});
    await page.tap('#btnSend');
    await until(async()=>{await flush(); return page.evaluate(()=>!state.busy && !!state.messages.at(-1).stopped);});
    check(await page.evaluate(()=>state.messages.at(-1).stopped==='已停止'), '纯聊天停止立即生效');
    await page.fill('#inp','浏览器续聊'); await page.tap('#btnSend');
    await until(async()=>{await flush(); return page.evaluate(()=>!state.busy && state.messages.at(-1).text==='收到');});
    check(count('directPrompt')===4, '纯聊天停止后可继续问答');

    await page.fill('#inp','浏览器断流'); await page.tap('#btnSend');
    await until(async()=>{await flush(); return page.evaluate(()=>!state.busy && !!state.messages.at(-1).error);});
    const failed=await state();
    check(failed.ready===true && failed.closed===false && await page.evaluate(()=>!state.readOnly),
      '纯聊天断流失败后仍 ready，不把会话标成只读');
    await page.fill('#inp','浏览器再续'); await page.tap('#btnSend');
    await until(async()=>{await flush(); return page.evaluate(()=>!state.busy && state.messages.at(-1).text==='收到');});
    check(count('directPrompt')===6 && await page.evaluate(()=>state.messages.at(-1).text==='收到'&&!state.messages.at(-1).error),
      '纯聊天失败后继续问答成功，失败回答未进入上下文');
    const finalState=await state();
    check(count('acpPromptFor')===beforeAcpPrompt && finalState.serviceActive===false &&
      finalState.engine==='direct' && finalState.ready && !finalState.closed,
      '纯聊天全程未走 ACP 提示路径，运行时服务未启动');

    // A WebView reload alone retains the original AcpSession and static channel keys.
    // Exit the disposable JVM during a text stream and leave only the browser transcript.
    await page.fill('#inp','浏览器进程重建');await page.tap('#btnSend');
    await until(async()=>{await flush();return page.evaluate(()=>state.busy && state.acpMsg?.text==='收');});
    const prior=await state();
    check(prior.busy && !prior.serviceActive && await page.evaluate(()=>{
      const msg=store.read(state.id).messages.at(-1);
      return msg.interrupted && msg.text==='收' && msg.turnId===state.acpMsg.turnId;
    }),'首个纯聊天分块立即保存，在周期写入前已有中断恢复点');
    await page.fill('#inp','浏览器手动续聊');await page.tap('#btnQueue');
    await page.fill('#inp','重启后仍须保留的草稿');
    await page.waitForFunction(()=>store.read(state.id).draft==='重启后仍须保留的草稿');
    assert.ok((await state()).busy);
    agent.kill('SIGKILL');
    const [,signal]=await closed;
    startJvm('--browser-cold');
    assert.equal(signal,'SIGKILL');
    check((await state()).closed && !JSON.parse(await call('channelList'))[0].unlocked,
      '新 JVM 不保留上次连接或内存密钥');
    await page.reload();await page.waitForSelector('#engineNotice');
    check(await page.evaluate(p=>state.id===p.localId && state.sid===p.sessionId && state.readOnly && !state.busy &&
      !ACP.connectionId && state.queue.length===1 && state.messages.at(-1).interrupted && state.messages.at(-1).text==='收' &&
      !JSON.stringify(localStorage).includes('fixture-value'),prior) && count('directPrompt')===7 &&
      await page.inputValue('#inp')==='重启后仍须保留的草稿','进程退出后不重放，中断回复、待发消息和草稿可见');
    await page.tap('#btnRetry');await page.tap('#useChannel');
    await page.waitForFunction(()=>document.querySelector('#useChannel')?.textContent.includes('重新连接'));
    check(count('unlockChannel')===1 && (await state()).closed && count('directPrompt')===7,
      '模拟重新输入密钥后仍需手动确认连接');
    await page.tap('#useChannel');await flush();await page.waitForSelector('[data-q=resume]');
    const next=await state();
    check(next.ready && next.connectionId!==prior.connectionId && next.sessionId===prior.sessionId &&
      count('directPrompt')===7 && !next.busy && !next.serviceActive,'只恢复原模型和会话，连接已更换，待发队列保持暂停');
    const rejected=await call('directPrompt',{connection:prior.connectionId,local:prior.localId,turn:'late',
      text:'不应送达',history:'{}'});
    check(rejected==='-1' && !(await state()).busy,'重建前的连接无法向重建后的会话提交');
    await page.tap('[data-q=resume]');
    await until(async()=>{await flush();return page.evaluate(()=>!state.busy && state.messages.at(-1).text==='收到');});
    check(count('directPrompt')===9 && await page.inputValue('#inp')==='重启后仍须保留的草稿' &&
      await page.evaluate(()=>!state.queue.length && state.messages.at(-2).text==='浏览器手动续聊') &&
      !count('unexpectedLegacyPrompt') && !count('unexpectedStop') && errors.length===0,
      '重建后手动续发一次，保留独立草稿且不启动编程引擎');
  } finally {
    if (browser) await browser.close();
    if (agent.exitCode===null && !agent.signalCode) agent.stdin.end();
    const [code,signal]=await closed;
    if (signal!=='SIGKILL') assert.equal(code,0,'JVM 退出');
  }
}
test().catch(e=>{console.error(e);process.exitCode=1;});
