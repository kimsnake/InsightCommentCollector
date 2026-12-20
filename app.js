"use strict";
const $ = id => document.getElementById(id);
const HEADERS = ["Comment","Author","Type","Published","Likes","Reply Count","Comment ID","Parent ID"];
let rows = [], running = false, controller = null, videoId = "", requests = 0, topCount = 0, replyCount = 0;
const seen = new Set();
function getVideoId(input) {
  const s = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  let u; try { u = new URL(s); } catch { throw new Error("유효한 YouTube URL을 입력해 주세요."); }
  const host=u.hostname.toLowerCase().replace(/^www\./,"").replace(/^m\./,"");
  let id = "";
  if (host==="youtu.be") id=u.pathname.split("/")[1]||"";
  else if (["youtube.com","youtube-nocookie.com","music.youtube.com"].includes(host)) {
    const path=u.pathname.split("/").filter(Boolean);
    if (path[0]==="watch") id=u.searchParams.get("v")||"";
    else if (["shorts","live","embed"].includes(path[0])) id=path[1]||"";
  } else throw new Error("YouTube 주소만 지원합니다.");
  if (!/^[\w-]{11}$/.test(id)) throw new Error("영상 ID를 확인할 수 없습니다.");
  return id;
}
function showStatus(message,state="수집 중") {
  $("message").textContent=message; $("state").textContent=state;
  $("topCount").textContent=topCount.toLocaleString();
  $("replyCount").textContent=replyCount.toLocaleString();
  $("totalCount").textContent=rows.length.toLocaleString();
  $("requestCount").textContent=requests.toLocaleString();
  // API does not provide a stable final total. Activity indicator, not fake completion percent.
  $("progressbar").style.width=running ? (12+Math.min(75,requests*2))+"%" : (state==="완료"?"100%":"0%");
}
function errorText(e) {
  if (e?.name==="AbortError") return "수집이 중단되었습니다.";
  return e?.message || String(e);
}
async function api(endpoint,params,key) {
  const q=new URLSearchParams({...params,key});
  const url="https://www.googleapis.com/youtube/v3/"+endpoint+"?"+q;
  for (let retry=0;retry<4;retry++) {
    if (controller.signal.aborted) throw new DOMException("Cancelled","AbortError");
    let response;
    try { response=await fetch(url,{signal:controller.signal}); }
    catch(e) {
      if (e.name==="AbortError") throw e;
      if (retry===3) throw new Error("Google API 연결 실패: "+errorText(e));
      await pause((retry+1)*1200);continue;
    }
    requests++; showStatus("API 페이지 수집 중…");
    let body; try { body=await response.json(); } catch { throw new Error("응답을 JSON으로 읽을 수 없습니다."); }
    if (response.ok) return body;
    const reason=body?.error?.errors?.[0]?.reason||"";
    const msg=body?.error?.message||response.statusText;
    if ([429,500,502,503,504].includes(response.status) && !["quotaExceeded","dailyLimitExceeded"].includes(reason) && retry<3) {
      await pause((retry+1)*1400);continue;
    }
    throw new Error("YouTube API "+response.status+" ("+reason+"): "+msg);
  }
}
function pause(ms) { return new Promise((resolve,reject)=>{ const t=setTimeout(resolve,ms);controller.signal.addEventListener("abort",()=>{clearTimeout(t);reject(new DOMException("Cancelled","AbortError"));},{once:true}); }); }
function addComment(c,type,parent="") {
  if (!c?.id || seen.has(c.id)) return;
  seen.add(c.id);
  const s=c.snippet||{};
  rows.push([s.textDisplay || s.textOriginal || "",s.authorDisplayName||"",type,s.publishedAt||"",s.likeCount??0,s.totalReplyCount??0,c.id,parent||s.parentId||""]);
  if (type==="Reply") replyCount++; else topCount++;
}
async function fetchReplies(parentId,key) {
  let page="",visited=new Set();
  do {
    if (controller.signal.aborted) throw new DOMException("Cancelled","AbortError");
    const params={part:"snippet",parentId,maxResults:"100",textFormat:"plainText"};
    if (page) params.pageToken=page;
    const data=await api("comments",params,key);
    for (const c of data.items||[]) addComment(c,"Reply",parentId);
    showStatus("답글 수집 중… "+rows.length.toLocaleString()+"개");
    const next=data.nextPageToken||"";
    if (next && visited.has(next)) throw new Error("답글 페이지 토큰이 반복되었습니다.");
    if (next) visited.add(next);
    page=next;
  } while(page);
}
async function collect(key) {
  let page="",visited=new Set();
  do {
    if (controller.signal.aborted) throw new DOMException("Cancelled","AbortError");
    const params={part:"snippet",videoId,maxResults:"100",order:"time",textFormat:"plainText"};
    if (page) params.pageToken=page;
    const data=await api("commentThreads",params,key);
    for (const item of data.items||[]) {
      const top=item.snippet?.topLevelComment;
      if (!top) continue;
      addComment(top,"Comment");
      if ((item.snippet?.totalReplyCount||0)>0) await fetchReplies(top.id,key);
      showStatus("수집 중… "+rows.length.toLocaleString()+"개");
    }
    const next=data.nextPageToken||"";
    if (next && visited.has(next)) throw new Error("댓글 페이지 토큰이 반복되었습니다.");
    if (next) visited.add(next);
    page=next;
  } while(page);
}
function csv() {
  function cell(v) { const s=String(v??"").replace(/^[\u0000-\u001f]+/,""); const safe=/^[=+@\-\t\r]/.test(s) ? "'"+s : s; return '"'+safe.replaceAll('"','""')+'"'; }
  return "\ufeff"+[HEADERS,...rows].map(r=>r.map(cell).join(",")).join("\r\n")+"\r\n";
}
function save() {
  if (!rows.length) return;
  const blob=new Blob([csv()],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="tunepocket-youtube-comments-"+videoId+".csv";
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function buttons(active) {
  $("start").disabled=active;$("stop").disabled=!active;$("save").disabled=!rows.length;
}
$("start").addEventListener("click",async()=>{
  if(running) return;
  let key=$("apiKey").value.trim();
  try { videoId=getVideoId($("videoUrl").value);if(!key)throw new Error("API 키를 입력해 주세요."); }
  catch(e){$("error").hidden=false;$("error").textContent=errorText(e);return;}
  $("error").hidden=true;seen.clear();rows=[];requests=0;topCount=0;replyCount=0;controller=new AbortController();running=true;buttons(true);
  showStatus("댓글 수집을 시작합니다.");
  try {
    await collect(key);
    running=false;showStatus("수집 완료: "+rows.length.toLocaleString()+"개","완료");
  } catch(e) {
    running=false;const stopped=e?.name==="AbortError";
    showStatus(stopped?"수집 중단 — 부분 CSV 저장 가능":"오류 발생 — 부분 CSV 저장 가능",stopped?"중단":"오류");
    if(!stopped) {$("error").hidden=false;$("error").textContent=errorText(e);}
  } finally {key="";buttons(false);}
});
$("stop").addEventListener("click",()=>{if(controller)controller.abort();});
$("save").addEventListener("click",save);
window.InsightCollectorTest={getVideoId,HEADERS};