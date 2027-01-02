#!/usr/bin/env python3
"""Exercise the Java ACP client and HTTP fallback with this app's ARM64 tools and a local provider.

Run only with trusted extracted binaries. Requires JDK, ANDROID_JAR, ANDROID_JSON_JAR (real org.json)
and a bin directory with the APK's agy, codex and codex-acp. All runtime state is disposable.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time


class Model(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path.startswith('/probe/'):
            return self.probe()
        if self.path != '/channel/models' or self.headers.get('Authorization')!='Bearer fixture-value':
            self.send_error(403)
            return
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.end_headers()
        self.wfile.write(b'{"data":[{"id":"fixture-model-only"}]}')

    def probe(self):
        endpoint = self.path.split('/', 3)[-1]
        scenario = self.path.split('/')[2]
        self.server.probes.append((self.command, scenario, endpoint))
        if self.headers.get('Authorization') != 'Bearer fixture-value':
            self.send_error(401)
            return
        if scenario == 'redirect':
            self.send_response(302)
            self.send_header('Location', '/probe/forbidden/models')
            self.end_headers()
            return
        if scenario == 'denied':
            self.send_error(403, 'fixture-value')
            return
        if endpoint == 'models':
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.end_headers()
            ids = ['lab/model', 'lab/model', None, 'invalid model', 123, 'fixture-value', 'echo-fixture-value']
            ids += ['test-'+str(n) for n in range(300)] + ['fixture-model-only']
            data = json.dumps({'data':[{'id':value} for value in ids]})
            self.wfile.write((data if scenario=='ok' else '{"error":"fixture-value"}').encode())
            return
        chat = endpoint=='chat/completions'
        params = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        expected = {'model':'fixture-model-only','stream':True,
                    ('messages' if chat else 'input'):[{'role':'user','content':'Reply OK.'}]}
        if not chat:
            expected['store'] = False
        if params!=expected or self.headers.get('Accept')!='text/event-stream':
            self.send_error(422)
            return
        self.send_response(200)
        self.send_header('Content-Type','application/json' if scenario=='plain' else 'text/event-stream')
        self.end_headers()
        if scenario=='failed':
            self.wfile.write(b'data: {"type":"response.failed","error":{"message":"fixture-value"}}\n\n')
        elif chat:
            self.wfile.write(b'data: {"choices":[{"delta":{"content":"OK"}}]}\n\n')
            if scenario=='ok':
                self.wfile.write(b'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n')
        else:
            self.wfile.write(b'data: {"type":"response.output_text.delta","delta":"OK"}\n\n')
            if scenario=='ok':
                self.wfile.write(b'data: {"type":"response.completed","error":null,"response":{"status":"completed"}}\n\n')

    def direct(self):
        chat = self.path == '/direct/chat/completions'
        params = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        field = 'messages' if chat else 'input'
        messages = params.get(field, [])
        question = messages[-1]['content'] if messages else ''
        if question.startswith('浏览器'):
            # Browser v93 E2E: history grows as complete turns accumulate; the
            # exact expected arrays are asserted in main after the child exits.
            prior = messages[:-1] if messages else []
            if any(set(p) != {'role','content'} or p.get('role') not in ('user','assistant')
                   or not isinstance(p.get('content'), str) for p in prior):
                self.send_error(422)
                return
            self.server.browser_priors.append(prior)
        else:
            prior = [{'role':'user','content':'你好'}, {'role':'assistant','content':'收到'}] if question=='继续' else []
        wanted = {'model':'fixture-model-only','stream':True,field:prior+[{'role':'user','content':question}]}
        if not chat:
            wanted['store'] = False
        if (params!=wanted or self.headers.get('Authorization')!='Bearer fixture-value' or
                self.headers.get('Accept')!='text/event-stream' or self.path not in ('/direct/chat/completions','/direct/responses')):
            self.send_error(422)
            return
        self.server.direct_calls.append(('chat' if chat else 'responses',question))
        if question=='拒绝':
            self.send_error(401,'fixture-value')
            return
        self.send_response(200)
        self.send_header('Content-Type','text/event-stream; charset=utf-8')
        self.end_headers()
        def emit(data):
            self.wfile.write(('data: '+json.dumps(data,ensure_ascii=False)+'\r\n\r\n').encode('utf-8'))
            self.wfile.flush()
        try:
            self.wfile.write(b'\xef\xbb\xbf: keep-alive\r\n\r\n')
            emit({'choices':[{'delta':{'reasoning_content':'不要展示'}}]} if chat else
                    {'type':'response.reasoning_summary_text.delta','delta':'不要展示'})
            for chunk in ['收','到']:
                emit({'choices':[{'index':0,'delta':{'content':chunk}}]} if chat else
                        {'type':'response.output_text.delta','delta':chunk})
                if question.endswith('暂停') and chunk=='收':
                    time.sleep(.4)
                if question=='浏览器进程重建' and chunk=='收':
                    time.sleep(6)  # The test process exits with the stream still open.
            if question.endswith('断流'):
                return
            emit({'choices':[{'delta':{},'finish_reason':'stop'}]} if chat else
                    {'type':'response.completed','response':{'status':'completed'}})
        except (ConnectionResetError,BrokenPipeError):
            pass

    def chat(self,params):
        messages=params.get('messages',[])
        requests=self.server.chat
        latest=next((json.dumps(m,ensure_ascii=False) for m in reversed(messages) if m.get('role')=='user'),'')
        all_text=json.dumps(messages,ensure_ascii=False)
        tools=[t['function']['name'] for t in params.get('tools',[]) if t.get('type')=='function']
        if (self.headers.get('Authorization')!='Bearer fixture-value' or params.get('model')!='fixture-model-only' or
                params.get('stream') is not True or 'input' in params or 'functions__list_agent_models' not in tools or not messages):
            requests.append('unexpected body');self.send_error(422);return
        self.send_response(200)
        self.send_header('Content-Type','text/event-stream')
        self.end_headers()
        def emit(delta,reason=None):
            payload={'choices':[{'index':0,'delta':delta,'finish_reason':reason}]}
            self.wfile.write(('data: '+json.dumps(payload,ensure_ascii=False)+'\n\n').encode())
            self.wfile.flush()
        if '聊天协议模拟断流' in latest:
            requests.append('lost')
            emit({'tool_calls':[{'index':0,'id':'call_lost','type':'function','function':{'name':'functions__list_agent_models','arguments':'{'}}]})
            return
        if '聊天协议工具测试' in latest:
            if '聊天协议首轮' not in all_text or '收到' not in all_text:requests.append('history lost')
            if messages[-1]['role']=='tool':
                result=messages[-1]
                linked=any(call.get('id')=='call_list' and call['function'].get('name')=='functions__list_agent_models' and
                           json.loads(call['function']['arguments'])=={} for m in messages for call in m.get('tool_calls',[]))
                ok=result.get('tool_call_id')=='call_list' and linked and 'Available model' in result.get('content','')
                requests.append('tool-return' if ok else 'bad tool return')
            elif 'tool-start' not in requests:
                requests.append('tool-start')
                emit({'role':'assistant','tool_calls':[{'index':0,'id':'call_list','type':'function','function':{'name':'functions__list_agent_models','arguments':'{'}}]})
                emit({'tool_calls':[{'index':0,'function':{'arguments':'}'}}]})
                emit({},'tool_calls');return
            else:requests.append('repeated')
        elif '聊天协议图片' in latest:
            requests.append('image' if 'image_url' in latest and 'data:image/png;base64,' in latest else 'lost image')
        elif '聊天协议首轮' in latest:requests.append('first')
        else:requests.append('other')
        emit({'role':'assistant','content':'收'})
        emit({'content':'到'})
        emit({},'stop')

    def do_POST(self):
        if self.path.startswith('/direct/'):
            return self.direct()
        if self.path.startswith('/probe/'):
            return self.probe()
        if self.path=='/channel/chat/completions':
            return self.chat(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
        if self.path not in ('/v1/responses','/channel/responses'):
            self.send_error(404)
            return
        params = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        messages = params.get('input', '')
        inputs = json.dumps(messages, ensure_ascii=False)
        latest = next((json.dumps(m,ensure_ascii=False) for m in reversed(messages)
                       if isinstance(m,dict) and m.get('role') == 'user'), '')
        if '聊天协议' in latest:self.server.wrong_route=True
        if self.path == '/channel/responses':
            self.server.custom.append((params.get('model'),self.headers.get('Authorization')=='Bearer fixture-value',params.get('store')))
            if '模拟授权过期' in latest:
                self.send_error(401)
                return
        elif '独立渠道模拟请求' in latest or '渠道继续使用' in latest or '模拟授权过期' in latest:
            self.server.wrong_route=True
        if '第二轮测试' in inputs and '第一轮测试' in inputs:
            self.server.saw_context.set()
        if '不要发送错误图片' in latest:
            self.server.bad_image.set()
        if '图片链路测试' in latest and 'input_image' in latest and 'data:image/png;base64,' in latest:
            self.server.saw_image.set()
        for name in ('队列第一次','队列第二次'):
            if name in latest:
                self.server.queue.append(name)
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        if '页面等待测试' in latest:
            self.server.web_count += 1
            (self.server.work / 'web-received').touch()
            self.server.web_release.wait(timeout=20)
            return
        if '延迟测试' in inputs and not (self.server.work / 'delayed').exists():
            (self.server.work / 'delayed').touch()
            time.sleep(5)
            return

        def emit(event, **extra):
            kind = 'response.' + event
            data = json.dumps(dict(type=kind, **extra), ensure_ascii=False)
            self.wfile.write(f'event: {kind}\ndata: {data}\n\n'.encode())
            self.wfile.flush()

        uid = str(time.monotonic_ns())
        response = dict(id='resp_' + uid, object='response', status='in_progress', output=[])
        item = dict(type='message', role='assistant', id='msg_' + uid, status='in_progress', content=[])
        emit('created', response=response)
        emit('output_item.added', output_index=0, item=item)
        for char in '收到':
            emit('output_text.delta', item_id=item['id'], content_index=0, output_index=0, delta=char)
        item.update(status='completed', content=[dict(type='output_text', text='收到', annotations=[])])
        emit('output_item.done', output_index=0, item=item)
        response.update(status='completed', output=[item], usage=dict(input_tokens=11,output_tokens=2,total_tokens=13))
        emit('completed', response=response)


def main():
    if len(sys.argv) not in (2,3) or (len(sys.argv) == 3 and sys.argv[2] != '--browser'):
        sys.exit('usage: python3 tools/test-offline.py <extracted-bin-dir> [--browser]')
    repo = Path(__file__).resolve().parents[1]
    binaries = Path(sys.argv[1]).resolve()
    sdk = Path(os.environ['ANDROID_JAR']).resolve(strict=True)
    android_json = Path(os.environ['ANDROID_JSON_JAR']).resolve(strict=True)
    for item in ('codex', 'codex-acp'):
        if not os.access(binaries / item, os.X_OK):
            sys.exit('missing executable: ' + item)
    with tempfile.TemporaryDirectory(prefix='codex-mobile-') as temp, ThreadingHTTPServer(('127.0.0.1',0), Model) as server:
        root = Path(temp)
        home, work, config, build = root/'home', root/'work', root/'home'/'.codex', root/'classes'
        for d in (home, work, config, build):
            d.mkdir(mode=0o700)
        guest = home / 'runtime' / 'rootfs' / 'root'
        guest.mkdir(parents=True)
        (guest / 'sample.png').write_bytes(base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGUlEQVR4nGMUyotnIAUwkaR6VMOohiGlAQDdEwD/xu2BEAAAAABJRU5ErkJggg=='))
        (root/'bin').symlink_to(binaries, target_is_directory=True)
        (config/'config.toml').write_text(f'''model_provider = "offline_test"
model = "offline-test"
approval_policy = "never"
sandbox_mode = "read-only"
check_for_update_on_startup = false
[model_providers.offline_test]
name = "Local test fixture"
base_url = "http://127.0.0.1:{server.server_port}/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
''', encoding='utf-8')
        server.work, server.saw_context = work, threading.Event()
        server.saw_image, server.bad_image, server.queue = threading.Event(), threading.Event(), []
        server.custom,server.wrong_route,server.chat=[],False,[]
        server.probes=[]
        server.direct_calls=[]
        server.browser_priors=[]
        server.web_count, server.web_release = 0, threading.Event()
        threading.Thread(target=server.serve_forever,daemon=True).start()
        proxy = 'http://127.0.0.1:9'
        env = dict(HOME=str(home), CODEX_HOME=str(config), AGY_HOME=str(root), LANG='C.UTF-8', FIXTURE_PORT=str(server.server_port),
                   PATH=f'{binaries}:/usr/bin:/bin', HTTP_PROXY=proxy, HTTPS_PROXY=proxy, ALL_PROXY=proxy,
                   NO_PROXY='127.0.0.1,localhost')
        if os.access(binaries/'antigravity',os.X_OK):
            env.update(TEST_ANTIGRAVITY='1', GOOGLE_APPLICATION_CREDENTIALS=str(home/'no-credentials'),
                       CLOUDSDK_CONFIG=str(home/'gcloud'), GOOGLE_CLOUD_DISABLE_GCE_CHECK='true',
                       GCE_METADATA_HOST='127.0.0.1:0', GCE_METADATA_IP='127.0.0.1:0',
                       DO_NOT_TRACK='1', CI='1', GRPC_PROXY=proxy, grpc_proxy=proxy)
        cp = os.pathsep.join([str(build), str(android_json), str(sdk), str(repo/'vendor'/'shizuku'/'*')])
        try:
            subprocess.run(['javac','--release','8','-encoding','UTF-8','-classpath',cp,'-d',build,
                            'src/ImageTask.java','src/DisplayLink.java','src/shizuku/DisplayService.java','src/CodexShellXX.java','src/HiveCoordinator.java','src/PrivilegeBroker.java','src/VirtualScreenController.java','src/MossVirtualScreenCore.java','src/MobileChannel.java','src/DirectChat.java','src/ProjectTransfer.java','src/ChatProtocol.java','src/TurnAlerts.java','src/AntigravityLogin.java','src/CodexLogin.java','src/QuotaQuery.java','src/McpConfigStore.java','src/SshHostStore.java','tools/test-native/Log.java','tools/test-native/android/util/Base64.java',
                            'tools/test-native/OfflineSessionTest.java','tools/test-native/HiveCoordinatorTest.java','tools/test-native/VirtualScreenTest.java','tools/test-native/McpConfigStoreTest.java','tools/test-native/SshHostStoreTest.java'],
                           cwd=repo, check=True)
            subprocess.run([shutil.which('java'),'-cp',cp,'com.codexmobile.terminalapp.OfflineSessionTest'],
                           cwd=work,env=env,check=True,timeout=120)
            expected=[('GET',case,'models') for case in ('ok','redirect','invalid')]
            for endpoint in ('responses','chat/completions'):
                expected += [('POST',case,endpoint) for case in ('ok','denied','plain','truncated')]
            expected.append(('POST','failed','responses'))
            if server.probes!=expected:
                raise RuntimeError('渠道检测请求乱序、重复或跨端点 '+str(server.probes))
            print('PASS  拉取目录、流式测试只访问对应端点各一次，无重定向、重试或协议回退',flush=True)
            if server.direct_calls != [(protocol,q) for protocol in ('responses','chat')
                                       for q in ('你好','继续','拒绝','断流','暂停','新一轮')]:
                raise RuntimeError('纯聊天请求乱序、重复或跨端点 '+str(server.direct_calls))
            print('PASS  纯聊天只提交明确的文字上下文，两种协议均无工具、文件、重复或自动回退',flush=True)
            server.direct_calls.clear()
            if not server.saw_context.is_set():
                raise RuntimeError('续聊请求中缺少首轮上下文')
            print('PASS  本地模型在续聊时收到了首轮上下文', flush=True)
            if server.bad_image.is_set() or not server.saw_image.is_set():
                raise RuntimeError('图文链路检查失败')
            print('PASS  模拟服务收到 PNG 图片块和对应问题，未收到缺图的请求', flush=True)
            if server.wrong_route or server.custom != [('fixture-model-only',True,False)]*3:
                raise RuntimeError('独立渠道的路由、模型、凭据或提交次数不符 '+str(server.custom))
            print('PASS  自定义渠道三次提交都走指定地址与模型，401 未重试或回退',flush=True)
            if server.chat!=['first','tool-start','tool-return','image','lost']:
                raise RuntimeError('聊天协议或工具回传不符合预期 '+str(server.chat))
            print('PASS  Chat Completions 多轮、分段工具调用及回传、图片和断流各一次，无跨协议或重复请求',flush=True)
            subprocess.run([shutil.which('node'),repo/'tools'/'test-bridge.js',binaries/'codex-acp'],
                           cwd=work,env=env,check=True,timeout=65)
            if '--browser' in sys.argv:
                browser_env = dict(env)
                for name in ('WEB_ASSETS', 'PLAYWRIGHT_BROWSERS_PATH', 'NODE_PATH'):
                    if os.environ.get(name):
                        browser_env[name] = os.path.abspath(os.environ[name]) if name == 'WEB_ASSETS' else os.environ[name]
                subprocess.run([shutil.which('node'),repo/'tools'/'test-integration.js',shutil.which('java'),cp],
                               cwd=work,env=browser_env,check=True,timeout=100)
                if server.web_count != 1:
                    raise RuntimeError('首条消息在重载前后提交次数异常 ' + str(server.web_count))
                print('PASS  页面两次重载后模型只收到一次初始请求',flush=True)
                if server.queue != ['队列第一次', '队列第二次']:
                    raise RuntimeError('队列提交顺序或次数错误 '+str(server.queue))
                print('PASS  服务依次收到两条问题，各一次',flush=True)
                expected_browser_calls = [('responses', q) for q in
                                          ('你好','继续','浏览器暂停','浏览器续聊','浏览器断流','浏览器再续',
                                           '浏览器进程重建','浏览器手动续聊')]
                if server.direct_calls != expected_browser_calls:
                    raise RuntimeError('浏览器纯聊天请求乱序、重复或跨协议 '+str(server.direct_calls))
                pairs = [
                    {'role':'user','content':'你好'}, {'role':'assistant','content':'收到'},
                    {'role':'user','content':'继续'}, {'role':'assistant','content':'收到'},
                ]
                resumed = pairs + [
                    {'role':'user','content':'浏览器续聊'}, {'role':'assistant','content':'收到'},
                ]
                recovered = resumed + [
                    {'role':'user','content':'浏览器再续'}, {'role':'assistant','content':'收到'},
                ]
                expected_browser_priors = [pairs[:], pairs[:], resumed, resumed, recovered, recovered]
                if server.browser_priors != expected_browser_priors:
                    raise RuntimeError('浏览器纯聊天上下文不符 '+str(server.browser_priors))
                print('PASS  浏览器纯聊天只把完整问答作为上下文：停止与失败的回答不带入续聊',flush=True)
                print('PASS  新 JVM 的请求不含进程退出前的半轮对话、未发草稿或服务端历史引用',flush=True)
        finally:
            server.web_release.set()
            server.shutdown()


if __name__ == '__main__':
    main()
