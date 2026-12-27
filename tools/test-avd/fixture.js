// Test data only. Mounted by the offline QA package, never by the preview app.
(() => {
  const api=window.Codex, f=window.lab;
  const details=JSON.parse(api.info());
  api.info=()=>JSON.stringify({...details,version:'离线界面验收',versionCode:95,demo:true,nativeBack:true,pkg:'com.codexmobile.terminalapp.uicheck95',systemDark:QaChrome.night(),
    ...(QaChrome.firstUse()?{launcher:true,ubuntu:false}:{})});
  api.windowInsets=()=>QaChrome.insets();
  api.setChromeStyle=(mode,top,bottom)=>QaChrome.style(mode,top,bottom);
  const open=f.start;
  f.start=(...args)=>{
    const anti=args[0]==='antigravity';
    f.auto=!anti;
    const rc=open(...args), connection=f.info.connectionId;
    if(anti && rc==='starting')setTimeout(()=>{
      if(connection===f.info.connectionId)f.auth();
    },90);
    return rc;
  };
  // Don't open a browser, request credentials or hang a test turn.
  api.antigravityLogin=()=>{
    setTimeout(()=>f.sign({cancelled:true,ok:false,checkOnly:false}),75);
    return 'started';
  };
  api.acpPromptFor=()=>'-1';
  const service={id:'qa',unlocked:true,model:'demo/writer',name:'离线示例渠道',base:'https://example.invalid/v1',protocol:'chat'};
  const models=[service.model,'demo/reviewer','demo/tutor','demo/editor','demo/planner','demo/reader'];
  const probes=new Map();
  let timer;
  api.channelList=()=>JSON.stringify([service]);
  api.probeChannel=(requestId,action,id,base,model)=>{
    if(id!==service.id)return '请使用离线测试数据';
    const task=setTimeout(()=>{
      probes.delete(requestId);
      const found=models.includes(model), scope=action==='test' && model?'model':'catalog';
      const ok=scope==='catalog'||found;
      window.onNative('channel','probe',JSON.stringify({requestId,action,id,scope,ok,unlocked:true,found,models,
        error:ok?'':'请从示例目录选择一个模型'}));
    },460);
    probes.set(requestId,task);
    return 'started';
  };
  api.cancelChannelProbe=id=>{clearTimeout(probes.get(id));probes.delete(id);return 'ok';};
  api.openChannel=(cwd,sid,id,model,restricted,engine)=>{
    if(engine!=='direct' || id!==service.id || !models.includes(model) || restricted)return 'invalid';
    if(f.info.busy)return 'busy';
    const serial=++f.serial;
    f.options=[];
    f.info={engine,cwd,restricted,channel:id,channelModel:model,connectionId:'qa-'+serial,
      sessionId:sid || 'direct-qa-'+serial,ready:true,closed:false,auth:'unknown',localId:''};
    return 'ready';
  };
  api.directPrompt=(connection,localId,turnId,text,raw)=>{
    const info=f.info;
    if(info.engine!=='direct' || !info.ready || info.busy || info.connectionId!==connection)return '-1';
    const data=JSON.parse(raw);
    if(data.session!==info.sessionId || data.model!==info.channelModel || data.channel!==info.channel || localId!==data.local)return '-1';
    Object.assign(info,{busy:true,localId,turnId});
    timer=setTimeout(()=>{
      if(f.info===info && info.busy && info.turnId===turnId)f.done('### 周末出行计划\n\n> 离线示例 · 本轮附带 '+data.turns.length+' 轮问答。\n\n| 时间 | 安排 | 用时 |\n|---|---|---:|\n|09:00|环湖散步|1 小时|\n|10:00|拍照|30 分钟|\n\n- [x] 确定路线\n- [ ] 准备饮用水');
    },1200);
    return String(f.serial);
  };
  api.acpCancel=()=>{
    if(f.info.engine!=='direct' || !f.info.busy)return 'noop';
    clearTimeout(timer);
    f.info.busy=false;
    setTimeout(()=>f.emit('acp_done',{stopReason:'cancelled',mobileTurn:f.info.turnId}),0);
    return 'sent';
  };
  delete api.exec;
  delete api.kill;
  const css=document.createElement('style');
  css.textContent='#btnTerm,#settingsTerm,[data-mode=codex]{display:none!important}';
  document.head.appendChild(css);
  document.querySelector('#btnTerm').removeAttribute('aria-label');
  document.querySelector('#btnTerm').hidden=true;
  document.querySelector('#btnTerm').insertAdjacentHTML('beforebegin','<span style="font-size:11px;color:var(--green);flex-shrink:0">离线测试</span>');
})();
