#!/usr/bin/env node
/** Simulated Android bridge. No login, external service, credentials or device. */
const {chromium}=require('playwright');
const {tapSessionTool} = require('./ui-session');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const home=pathToFileURL(path.resolve(process.env.WEB_ASSETS || path.join(__dirname,'../src/www'),'index.html')).href;

function install() {
  // Names for display tests only, from the submitted screenshot. Production reads the live directory.
  const sample=['GPT-6.2-Sol','GPT-6.2-Astra','GPT-6.1 Terra','GPT-6.1-Sol','GPT-6-Astra','GPT-6.3-Astra',
    'GPT-6-Sol','GPT-6-Luna','GPT-5.6-Sol','GPT-5.6-Terra','GPT-5.6-Luna','GPT-5.5'];
  const option=(value,name=value)=>({value,name});
  const catalog=engine=>engine==='antigravity' ? [
    {id:'variant',category:'model',currentValue:'mock-a',options:[{group:'group',options:[option('mock-a','测试模型 A'),option('mock-b','测试模型 B')]}]},
    {id:'budget',category:'thought_level',currentValue:'low',options:[option('low'),option('high')]}] : [
    {id:'model',currentValue:'index-5',options:sample.map((name,i)=>option('index-'+i,name))},
    {id:'reasoning_effort',currentValue:'high',options:['low','medium','high','xhigh'].map(s=>option(s))}];
  const f=window.lab={calls:[],styles:[],config:[],login:[],prompts:[],jobs:[],history:[],serial:0,auto:true,
    info:{closed:true,cwd:'/root',engine:'codex',sessionId:'',connectionId:''},
    emit(kind,data,connection=f.info.connectionId){window.onNative('acp',kind,typeof data==='string'?data:JSON.stringify(data),connection);},
    ready(){Object.assign(f.info,{closed:false,ready:true,auth:'logged_in'});f.emit('acp_ready',{engine:f.info.engine,configOptions:f.options});},
    auth(){Object.assign(f.info,{closed:true,busy:false,ready:false,sessionId:'',queued:0,auth:'logged_out'});f.emit('acp_auth','反重力需要独立登录。');},
    sign(data){window.onNative('antigravity','signin',JSON.stringify(data));},
    start(engine,cwd,sid='',channel='',restricted=false){
      if(f.refuse)return f.refuse;
      if(f.info.busy || f.info.queued)return 'busy';
      const serial=++f.serial, connectionId='connection-'+serial;
      f.calls.push({engine,cwd,sid,channel,restricted,connectionId});
      f.options=catalog(engine);
      f.info={engine,cwd,restricted,channel,connectionId,sessionId:sid || engine+'-'+serial,ready:false,closed:false,auth:'unknown',localId:''};
      if(f.auto)setTimeout(()=>{if (f.info.connectionId===connectionId) f.ready();},15);
      return 'starting';
    },
    done(text){
      const {turnId,sessionId}=f.info;
      f.emit('acp_update',{sessionId,mobileTurn:turnId,mobileSequence:1,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}});
      f.info.busy=false;f.emit('acp_done',{mobileTurn:turnId,stopReason:'end_turn'});
    },
  };
  window.Codex={
    info:()=>JSON.stringify({version:'0.4.1',versionCode:90,root:'/root',pkg:'com.codexmobile.terminalapp.preview'}),
    prefs:()=>null, setChromeStyle:(...args)=>f.styles.push(args),acpState:()=>JSON.stringify(f.info),
    acpStart:()=>f.start('codex','/root'),acpNewSession:()=>f.start('codex','/root'),acpResume:sid=>f.start('codex','/root',sid),
    acpProject:(cwd,sid)=>f.start('codex',cwd,sid),acpEngine:(cwd,sid,engine)=>f.start(engine,cwd,sid),
    acpWithChannel:(cwd,sid,ch)=>f.start('codex',cwd,sid,ch),acpScoped:(cwd,sid,ch,ro)=>f.start('codex',cwd,sid,ch,ro),
    acpStop:()=>{f.info.closed=true;},
    acpConfigure(connection,id,value){
      if (connection!==f.info.connectionId)return 'noop';
      f.config.push({connection,id,value});
      f.options.find(o=>o.id===id).currentValue=value;
      setTimeout(()=>f.emit('acp_config',{configOptions:f.options},connection),15);
      return 'sent';
    },
    acpPromptFor(connection,localId,turnId,text){
      if(connection!==f.info.connectionId || f.info.closed)return '-1';
      f.prompts.push({engine:f.info.engine,connection,localId,turnId,text});
      Object.assign(f.info,{busy:true,localId,turnId});return f.info.ready?'7':'queued';
    },
    channelList:()=>JSON.stringify([{id:'local',model:'本地测试模型',name:'示例渠道',unlocked:true}]),
    antigravityLogin(check){f.login.push(check);return 'started';},
    exec:cmd=>String(f.jobs.push(cmd)),kill:()=>{},
  };
}

async function main(){
  const browser=await chromium.launch({args:['--disable-gpu','--disable-dev-shm-usage']});
  const errors=[];
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:2,locale:'zh-CN',reducedMotion:'reduce',colorScheme:'light'});
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  page.on('request',r=>{if(!r.url().startsWith('file:'))errors.push('unexpected request');});
  await page.addInitScript(install);
  let tests=0;
  const check=(ok,name)=>{assert.ok(ok,name);tests++;console.log('PASS ',name);};
  const tap=s=>page.locator(s).first().tap();
  const el=s=>page.locator(s).first();
  const wait=()=>page.waitForFunction(()=>ACP.phase==='ready' && !state.resuming);
  const frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const bars=async(mode,top,bottom,label)=>{
    await frame();const value=await page.evaluate(()=>lab.styles.at(-1));
    check(JSON.stringify(value)===JSON.stringify([mode,top,bottom]),label+' '+JSON.stringify(value));
  };
  const shot=async name=>{
    if(!process.env.SCREENSHOTS)return;
    fs.mkdirSync(process.env.SCREENSHOTS,{recursive:true});await frame();
    await page.screenshot({path:path.join(process.env.SCREENSHOTS,name+'.png')});
  };
  const anti='#engineChoices [data-engine=antigravity]',codex='#engineChoices [data-engine=codex]';
  try {
    await page.goto(home);await wait();
    await bars('system','#fcfdfb','#fcfdfb','主页两侧系统栏使用页面亮色');
    await shot('home-light');
    for(const [width,height] of [[320,568],[360,352],[390,844],[844,390]]){
      await page.setViewportSize({width,height});await frame();
      check(await page.evaluate(()=>{
        const title=document.querySelector('#btnEngine'), top=document.querySelector('.top');
        const rect=title.getBoundingClientRect();
        return title.ariaLabel.includes('Antigravity') && title.querySelector('#engName').textContent==='Codex' &&
          Math.abs((rect.left+rect.right)/2-innerWidth/2)<1 && title.scrollWidth<=title.clientWidth+1 &&
          top.scrollWidth<=top.clientWidth+1 && document.querySelector('#btnSearch').getBoundingClientRect().left>=rect.right;
      }),'顶栏居中显示当前引擎，保留双引擎入口，无重叠 '+width+'×'+height);
    }
    await page.setViewportSize({width:390,height:844});
    await tap('#btnModel'); await bars('system','#fcfdfb','#fcfdfb','紧凑浮窗不改变系统栏颜色');
    await tap('#effortModel'); await bars('system','#a9b1ae','#fcfdfb','模型上方匹配遮罩，下方匹配面板');
    check(await page.evaluate(()=>document.querySelector('#modelList button').classList.contains('selected') &&
      document.querySelector('#pickerEngine').ariaLabel.includes('Codex') && document.querySelector('#modelCount').textContent==='12 个'),
      '截图样例中的 12 个模型使用应用面板，当前模型排在首位，读屏显示当前引擎');
    await shot('models-light');
    await page.emulateMedia({colorScheme:'dark'});await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
    await bars('system','#0f1a17','#121816','面板打开期间响应系统深色');await shot('models-dark');
    await page.evaluate(()=>onNative('window','theme','light'));
    await bars('system','#a9b1ae','#fcfdfb','Android uiMode 变化优先于 WebView 默认配色');
    await page.evaluate(()=>onNative('window','theme','dark'));
    await tap('#modelClose');await bars('system','#121816','#121816','合上面板恢复一致深色');
    await tapSessionTool(page,'#btnTerm');await bars('system','#101b17','#101b17','终端上下同色');await tap('#btnTermClose');
    await tapSessionTool(page,'#btnState');await el('#theme').selectOption('light');await tap('#btnSheetDone');
    await bars('light','#fcfdfb','#fcfdfb','手选浅色不受系统深色影响');
    await page.evaluate(()=>onNative('window','theme','dark'));
    await bars('light','#fcfdfb','#fcfdfb','旋转及系统配置变更不覆盖手动模式');
    await page.evaluate(()=>{state.busy=true;lab.emit('acp_permission',{requestId:'p',command:'示例',title:'示例',timeoutSeconds:30});});
    await bars('light','#cacac9','#cacac9','权限弹窗两侧匹配遮罩');
    await page.evaluate(()=>{lab.emit('acp_permission_clear',{requestId:'p',reason:'timeout'});state.busy=false;});
    await bars('light','#fcfdfb','#fcfdfb','权限弹窗关闭后恢复本页颜色');
    await tap('#btnModel');await tap('#effortModel');await el('#modelQuery').focus();
    await page.evaluate(()=>{
      const q=document.querySelector('#modelQuery');q.dispatchEvent(new CompositionEvent('compositionstart'));
      q.value='未找到';q.dispatchEvent(new InputEvent('input',{isComposing:true}));
    });
    check(await page.locator('#modelList [data-value]').count()===12,'输入法组字时不刷新目录');
    await el('#modelQuery').dispatchEvent('compositionend');await tap('#modelList [data-reset]');
    check(await page.evaluate(()=>document.activeElement.id==='modelQuery') && await el('#modelQuery').inputValue()==='','清空搜索并保留输入焦点');
    await el('#modelQuery').fill('Sol');await page.keyboard.press('Escape');
    check(await el('#modelPicker').isVisible() && await el('#modelQuery').inputValue()==='','外接键盘 Escape 先清空，再退出选择器');
    await page.keyboard.press('Escape');
    check(await el('#effortRange').isVisible() && !await el('#modelList').isVisible(),'再次返回先收起模型列表并回到强度调节');
    await page.keyboard.press('Escape'); await el('#modelPicker').waitFor({state:'hidden'});
    await tap('#btnEngine');await shot('engines-light');await tap(codex);
    check(await page.evaluate(()=>lab.calls.length===1 && !panel),'再次选择当前引擎不建会话');
    await el('#inp').fill('保留原有 Codex 草稿');await tap('#btnEngine');
    for(const failure of ['busy','invalid','unsupported','missing']){
      await page.evaluate(name=>{lab.refuse=name;},failure);await tap(anti);
      check(await page.evaluate(()=>lab.calls.length===1 && state.engine==='codex' && store.engine==='codex' &&
        store.active===state.id && document.querySelector('#inp').value==='保留原有 Codex 草稿' && modelValue('model')==='index-5'),
        '切换被原生层拒绝时保留原草稿、目录和引擎 '+failure);
    }
    await page.evaluate(()=>{lab.refuse='';lab.auto=false;});await tap(anti);
    check(await page.evaluate(()=>state.engine==='antigravity' && lab.calls.length===2 && lab.calls[1].sid==='' && !state.id &&
      !document.querySelector('#inp').value && ACP.options.length===0 && store.items.length===1),'反重力只启动一次，不继承原引擎的对话和模型');
    await page.evaluate(()=>lab.auth());
    check(await page.evaluate(()=>ACP.phase==='auth' && ACP.auth==='logged_out' && state.readOnly && !lab.jobs.length &&
      document.querySelector('#engineDetail').textContent.includes('Antigravity')), '未登录显示 Antigravity 提示，不启用备用桥');
    await page.evaluate(()=>{document.querySelector('#toast').style.opacity='0';});await shot('signin');
    await tap('#btnRetry');
    check(await el('#btnRetry').isDisabled() && await page.evaluate(()=>lab.login.length===1 && lab.login[0]===false),'独立登录启动后禁止重复点按');
    await page.evaluate(()=>lab.sign({ok:false,cancelled:true,checkOnly:false}));
    check(await el('#btnRetry').isEnabled() && await page.evaluate(()=>lab.calls.length===2 && !lab.prompts.length && !lab.jobs.length),'取消登录不新建进程、不重发');
    await tap('#btnModel');await tap('#modelList [data-fix]');await page.evaluate(()=>{lab.auto=true;lab.sign({ok:true,checkOnly:false});});await wait();
    check(await page.evaluate(()=>lab.calls.length===3 && lab.login.length===2 && lab.calls[2].engine==='antigravity' &&
      !lab.prompts.length && !state.readOnly && ACP.auth==='logged_in'),'模拟授权成功仅重连反重力，不发消息');
    check(await el('#modelPicker').evaluate(e=>e.clientHeight<500) && await page.locator('#modelList [data-value]').count()===2,
      '两个模型的短列表随内容缩短，支持分组目录');
    await tap('#modelList [data-value=mock-b]');await page.waitForFunction(()=>!ACP.configPending);
    await page.evaluate(()=>{const r=document.querySelector('#effortRange');r.value='1';r.dispatchEvent(new Event('input',{bubbles:true}));r.dispatchEvent(new Event('change',{bubbles:true}));});
    await page.waitForFunction(()=>!ACP.configPending);
    check(await page.evaluate(()=>lab.config.map(o=>o.id).join()==='variant,budget' && lab.config.every(o=>o.connection===ACP.connectionId) &&
      modelValue('model')==='mock-b' && modelValue('reasoning_effort')==='high'),'按真实配置 ID 和连接设置模型及推理档位');
    await tap('#modelPrefs');
    check(await el('#btnChannels').isHidden() && await el('#btnScope').isVisible() && await el('#modelValue').textContent()==='测试模型 B' &&
      (await el('#version').textContent()).includes('0.4.1 Preview · vc90'),'反重力设置不混入 Codex 渠道，保留运行权限入口并显示已确认模型和新版本');
    await tap('#btnSheetDone');await el('#inp').fill('只发给反重力');await tap('#btnSend');await tap('#btnEngine');
    check(await el(codex).isDisabled() && await page.evaluate(()=>lab.prompts.length===1 && lab.prompts[0].engine==='antigravity'),
      '运行期间拒绝切换，问题只交给目标引擎');
    await tap('#engineClose');await page.evaluate(()=>lab.done('反重力回复示例'));
    await el('.assistant .macts').waitFor();await el('#inp').fill('反重力草稿');
    await page.evaluate(()=>{lab.history=[state.id,state.sid,ACP.connectionId];});
    await tap('#btnEngine');await tap(codex);await wait();
    check(await page.evaluate(()=>lab.calls.length===4 && lab.calls.at(-1).engine==='codex' && !lab.calls.at(-1).sid &&
      !state.messages.length && !document.querySelector('#inp').value && store.read(lab.history[0]).draft==='反重力草稿'),
      '切回 Codex 新开空会话，旧引擎的回复和草稿单独保留');
    await page.evaluate(()=>{
      const cid=lab.history[2];
      for (const [kind,value] of Object.entries({acp_config:{configOptions:[]},acp_options:{configOptions:[]},
          acp_ready:{engine:'antigravity',configOptions:[]},acp_auth:'旧账号',acp_error:'旧错误',acp_done:{stopReason:'end_turn'},
          acp_update:{update:{sessionUpdate:'tool_call',toolCallId:'old',title:'过期工具'}},acp_permission:{requestId:'old',command:'过期命令'}}))lab.emit(kind,value,cid);
    });
    check(await page.evaluate(()=>state.engine==='codex' && modelValue('model')==='index-5' && ACP.phase==='ready' && !state.messages.length &&
      !document.querySelector('#permission').open),'旧连接的模型、工具、完成、授权和错误事件全部丢弃');
    await tap('#btnDrawer');await tap('[data-chat]:has-text("只发给反重力")');await wait();
    check(await page.evaluate(()=>state.engine==='antigravity' && lab.calls.at(-1).sid===lab.history[1] && lab.prompts.length===1 &&
      state.messages.at(-1).text==='反重力回复示例' && document.querySelector('#inp').value==='反重力草稿'),'从历史按反重力会话 ID 恢复，通过原引擎续聊');
    await page.reload();await wait();
    check(await page.evaluate(()=>state.engine==='antigravity' && lab.calls.length===1 && lab.calls[0].engine==='antigravity' && lab.calls[0].sid===state.sid &&
      !!state.sid && !lab.prompts.length && document.querySelector('#inp').value==='反重力草稿'),'冷启动恢复反重力及其草稿，不重放消息');
    await tapSessionTool(page,'#btnState');await tap('#btnLogin');
    await page.evaluate(()=>{lab.info.connectionId='replaced';lab.sign({checkOnly:true,ok:false,error:'失效事件'});});
    check(await page.evaluate(()=>lab.login[0]===true && lab.calls.length===1 && ACP.auth==='logged_in'),'来自已替换连接的登录回调不污染当前账号状态');
    await tap('#btnSheetDone');await tap('#btnDrawer');await tap('[data-chat]:has-text("保留原有 Codex 草稿")');await wait();
    check(await page.evaluate(()=>state.engine==='codex' && !lab.calls.at(-1).sid && document.querySelector('#inp').value==='保留原有 Codex 草稿'),'原来没发送的 Codex 草稿仍能独立恢复');
    await page.evaluate(()=>newSession('/root/project','local',true,'codex'));await wait();await tap('#btnEngine');await tap(anti);
    check(await el('#engineApply').isVisible() && await page.evaluate(()=>state.engine==='codex' && state.channel==='local' && state.restricted),
      '从自定义渠道或只读模式切出需要明确确认');
    await page.keyboard.press('Escape');
    check(await page.evaluate(()=>panel==='enginePicker' && $('#engineApply').hidden && state.engine==='codex' &&
      $('#engineChoices [aria-pressed=true]').dataset.engine==='codex'),'第一次返回只取消切换引擎确认，保留原渠道');
    await tap(anti);
    await tap('#engineApply');await wait();
    check(await page.evaluate(()=>state.engine==='antigravity' && !state.channel && !state.restricted && state.cwd==='/root/project' && !lab.calls.at(-1).sid),
      '确认后只保留项目，不携带原渠道和只读标记');
    for(const [field,value] of Object.entries({engine:'codex',cwd:'/root/elsewhere',channel:'other',restricted:true,localId:'other',connectionId:'old',sessionId:'other'})){
      const ok=await page.evaluate(([k,v])=>{
        const old=lab.info[k];lab.info[k]=v;const n=lab.prompts.length;send('不应提交');lab.info[k]=old;
        const valid=state.readOnly && n===lab.prompts.length && !state.busy;lab.ready();return valid;
      },[field,value]);check(ok,'单个身份字段改变时拒绝提交 '+field);
    }
    await page.evaluate(()=>{lab.auto=false;newSession();});
    await el('#inp').fill('启动中排队');await tap('#btnSend');await page.evaluate(()=>{lab.info.closed=true;lab.info.busy=false;lab.emit('acp_start_error','引擎未启动');});
    check(await page.evaluate(()=>ACP.phase==='error' && ACP.mode==='native' && !state.busy && !lab.jobs.length && lab.prompts.length===1),
      '反重力启动失败的排队请求不走 HTTP，不自动重试');
    await page.addInitScript(()=>{
      const key='codex.chat.v2.',id='old-record';
      localStorage.setItem(key+'index',JSON.stringify({active:id,cwd:'/root',items:[{id,cwd:'/root',title:'旧对话'}]}));
      localStorage.setItem(key+id,JSON.stringify({id,cwd:'/root',sid:'old-sid',messages:[{role:'user',text:'旧消息'}]}));
    });
    await page.reload();await wait();
    check(await page.evaluate(()=>state.engine==='codex' && lab.calls.length===1 && lab.calls[0].engine==='codex' && lab.calls[0].sid==='old-sid'),
      '旧版本无引擎字段的会话按 Codex 恢复');
    await page.evaluate(()=>{
      lab.auto=false;
      newSession();
      ACP.auth='logged_out';
      Object.assign(lab.info,{closed:true,ready:false,sessionId:'',startupDiagnostic:'找不到 Codex 命令（退出码 1）',lastError:'private-data'});
      lab.emit('acp_error',lab.info.startupDiagnostic);
    });
    await el('#inp').fill('保留待发草稿');
    await tap('#btnModel');
    check((await el('#modelList').textContent()).includes('找不到 Codex 命令（退出码 1）') &&
      await el('#modelList [data-fix]').textContent()==='重新连接','模型面板展示实际断开原因，旧登录状态不遮挡重连');
    await shot('startup-error');
    await tap('#modelClose');await page.evaluate(()=>LocalEngine.open());
    check((await el('.engine-list').textContent()).includes('找不到 Codex 命令') &&
      !(await el('.engine-list').textContent()).includes('private-data'),'本机引擎诊断只包含脱敏后的启动原因');
    await page.evaluate(()=>closePanel());await tap('#btnModel');await tap('#modelList [data-fix]');
    check(await page.evaluate(()=>ACP.phase==='starting' && lab.calls.length===3 && !lab.prompts.length && !lab.jobs.length) &&
      !(await el('#modelList').textContent()).includes('退出码'),'面板重试只启动一次，清除旧故障并保留草稿');
    await page.evaluate(()=>lab.ready());await wait();
    check(await page.locator('#modelList [data-value]').count()===12 && await el('#inp').inputValue()==='保留待发草稿' &&
      await el('#engineNotice').isHidden(),'重连成功后面板直接显示新模型，未自动发送草稿');
    await testHome(browser,check,errors);
    check(!errors.length,'无网页异常或外部请求');console.log('ALL PASS',tests);
  } catch(e){await shot('failure');throw e;} finally {await browser.close();}
}
async function testHome(browser,check,errors) {
  const page=await browser.newPage({viewport:{width:360,height:568},isMobile:true,hasTouch:true,
    locale:'zh-CN',reducedMotion:'reduce',colorScheme:'light'});
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  page.on('request',r=>{if(!r.url().startsWith('file:'))errors.push('unexpected request');});
  await page.addInitScript(install);
  await page.goto(home);
  await page.waitForFunction(()=>window.__cmReady && ACP.phase==='ready');
  const tap=s=>page.locator(s).tap(),back=()=>page.keyboard.press('Escape');
  const settled=()=>page.waitForFunction(()=>!panel && !panelBackPending && !panelExit);
  const rows=await page.evaluate(()=>{
    const chat={cwd:'/root',engine:'codex',messages:[{role:'user',text:'历史记录'}]};
    const samples={
      pinned:{title:'置顶任务'},today:{title:'阅读项目 <b>源码</b>'},draft:{draft:'草稿',messages:[]},
      archived:{},project:{cwd:'/root/another'},locked:{restricted:true},other:{engine:'antigravity'},
      first:{channel:'custom',channelModel:'one'},second:{channel:'custom',channelModel:'two'},
      direct:{engine:'direct',channel:'custom',channelModel:'one'}
    };
    for(const [id,fields] of Object.entries(samples)) {
      if(!store.save({...chat,id,...fields}))throw Error('failed to save '+id);
    }
    store.flag('pinned','pinned',true);store.flag('archived','archived',true);
    const visible=()=>{
      renderHomeTasks();
      return $$('#recentTasks [data-task]').map(el=>el.dataset.task).join(',');
    };
    state.channel='custom';state.channelModel='one';
    const channel=visible();
    state.channel=state.channelModel='';state.sshHost={name:'remote'};
    const remote=visible();
    state.sshHost=null;
    return {channel,remote,local:visible()};
  });
  check(rows.local==='pinned,today' && rows.channel==='first' && !rows.remote,
    '首页按项目、引擎、渠道模型和只读状态隔离记录，排除归档、草稿和远端会话');
  check(await page.evaluate(()=>$('#tasks-pinned') && $('#tasks-today').textContent.includes('<b>源码</b>') &&
    !$('#tasks-today b') && $('#suggestList').hidden),'置顶任务在前，标题按纯文字显示，有任务时收起快速开始');
  await tap('[aria-controls=tasks-today]');await tap('#suggestToggle');
  await page.fill('#inp','要保留的本地草稿');
  await tap('#btnSearch');
  check(await page.evaluate(()=>document.activeElement===$('#sessionSearch')),'首页点搜索直接聚焦会话搜索框');
  await page.fill('#sessionSearch','置顶任务');await back();
  check(await page.evaluate(()=>panel==='drawer' && !$('#sessionSearch').value && $$('.ditem').length>1),
    '会话搜索第一次返回清空关键词并恢复列表');
  await back();await settled();
  check(await page.evaluate(()=>$('#tasks-today').hidden && !$('#suggestList').hidden &&
    $('#suggestToggle').getAttribute('aria-expanded')==='true'),'关闭会话搜索后保留首页分组展开状态');
  await tap('#btnState');
  const top=await page.evaluate(()=>{
    $('#reasonSelect').scrollIntoView({block:'center'});
    return $('#sheet').scrollTop;
  });
  await tap('#reasonSelect');await tap('#effortModel');
  await page.fill('#modelQuery','Sol');await back();
  check(await page.evaluate(()=>panel==='modelPicker' && !$('#modelQuery').value && $$('#modelList [data-value]').length===12),
    '返回先清空模型搜索，保留模型列表');
  await page.goBack();
  check(await page.evaluate(()=>panel==='modelPicker' && !$('#effortModel').hidden &&
    document.activeElement===$('#effortModel')),'浏览器返回从模型列表回到思考强度');
  await back();
  check(top>0 && await page.evaluate(y=>panel==='sheet' && Math.abs($('#sheet').scrollTop-y)<2 &&
    document.activeElement===$('#reasonSelect'),top),'从强度浮窗返回设置时恢复滚动位置和焦点');
  await tap('#modelSelect');await tap('#pickerEngine');await back();
  check(await page.evaluate(()=>panel==='modelPicker' && document.activeElement===$('#pickerEngine')),
    '引擎列表可返回原模型选择器');
  await tap('#modelClose');await settled();
  check(await page.evaluate(()=>$('#inp').value==='要保留的本地草稿' && !lab.prompts.length &&
    document.activeElement===$('#btnState')),'关闭按钮直接回到首页，原草稿未发送');
  await tap('[aria-controls=tasks-today]');await tap('[data-task=today]');
  check(await page.evaluate(()=>state.id==='today' && $('#btnSearch').hidden && !$('#btnThreadActions').hidden &&
    $('#threadTools').contains($('#launchRow'))),'首页点记录继续对话，项目工具随对话移入更多菜单');
  await tap('#btnThreadActions');await tap('#btnState');await back();
  check(await page.evaluate(()=>panel==='threadMenu' && document.activeElement===$('#btnState')),
    '设置返回到对话工具菜单，不丢失原入口');
  await back();await settled();
  await page.close();
}
main().catch(e=>{console.error(e);process.exitCode=1;});
