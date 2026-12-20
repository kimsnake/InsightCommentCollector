"use strict";
const $ = id => document.getElementById(id);
const HEADERS = ["Comment","Author","Type","Published","Likes","Reply Count","Comment ID","Parent ID"];
let rows = [], running = false, controller = null, videoId = "", requests = 0, topCount = 0, replyCount = 0;
const seen = new Set();
let metadata=null, collectionState="대기";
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
    if (([429,500,502,503,504].includes(response.status)||reason==="processingFailure") && !["quotaExceeded","dailyLimitExceeded"].includes(reason) && retry<3) {
      await pause((retry+1)*1400);continue;
    }
    const err=new Error("YouTube API "+endpoint+" "+response.status+" ("+reason+"): "+msg);err.reason=reason;throw err;
  }
}
function pause(ms) { return new Promise((resolve,reject)=>{ const t=setTimeout(resolve,ms);controller.signal.addEventListener("abort",()=>{clearTimeout(t);reject(new DOMException("Cancelled","AbortError"));},{once:true}); }); }
function addComment(c,type,parent="",replyTotal=0) {
  if (!c?.id || seen.has(c.id)) return;
  seen.add(c.id);
  const s=c.snippet||{};
  rows.push([s.textDisplay || s.textOriginal || "",s.authorDisplayName||"",type,s.publishedAt||"",s.likeCount??0,replyTotal,c.id,parent||s.parentId||""]);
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
  await collectMetadata(key);
  let page="",visited=new Set(), order="time", pageSize="100";
  do {
    if (controller.signal.aborted) throw new DOMException("Cancelled","AbortError");
    const params={part:"snippet",videoId,maxResults:pageSize,order,textFormat:"plainText"};
    if (page) params.pageToken=page;
    let data;
    try {data=await api("commentThreads",params,key);}
    catch(e){if(page||e.reason!=="processingFailure")throw e;order="relevance";pageSize="50";metadata.warnings.push("최신순 조회 실패: 관련성순 50개 페이지로 재시도");data=await api("commentThreads",{...params,order,maxResults:pageSize},key);}

    for (const item of data.items||[]) {
      const top=item.snippet?.topLevelComment;
      if (!top) continue;
      addComment(top,"Comment","",item.snippet?.totalReplyCount??0);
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
  if (!rows.length && !metadata) return;
  const blob=new Blob([csv()],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="tunepocket-youtube-comments-"+videoId+".csv";
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function buttons(active) {
  $("start").disabled=active;$("stop").disabled=!active;$("save").disabled=active||(!rows.length&&collectionState!=="완료");$("saveInfo").disabled=active||!metadata;$("saveRaw").disabled=active||!metadata;
}
$("start").addEventListener("click",async()=>{
  if(running) return;
  let key=$("apiKey").value.trim();
  try { videoId=getVideoId($("videoUrl").value);if(!key)throw new Error("API 키를 입력해 주세요."); }
  catch(e){$("error").hidden=false;$("error").textContent=errorText(e);return;}
  $("error").hidden=true;seen.clear();rows=[];metadata=null;collectionState="수집 중";$("videoPreview").hidden=true;requests=0;topCount=0;replyCount=0;controller=new AbortController();running=true;buttons(true);
  showStatus("댓글 수집을 시작합니다.");
  try {
    await collect(key);
    running=false;collectionState="완료";showStatus("수집 완료: "+rows.length.toLocaleString()+"개","완료");
  } catch(e) {
    running=false;const stopped=e?.name==="AbortError";collectionState=stopped?"중단":"오류";if(metadata&&!stopped)metadata.warnings.push(errorText(e));
    showStatus(stopped?"수집 중단 — 부분 CSV 저장 가능":"오류 발생 — 부분 CSV 저장 가능",stopped?"중단":"오류");
    if(!stopped) {$("error").hidden=false;$("error").textContent=errorText(e);}
  } finally {key="";buttons(false);}
});
$("stop").addEventListener("click",()=>{if(controller)controller.abort();});
$("save").addEventListener("click",save);
async function collectMetadata(key) {
  const data=await api("videos",{part:"snippet,contentDetails,statistics,status,topicDetails,recordingDetails,liveStreamingDetails,localizations",id:videoId},key);
  const video=data.items?.[0];
  if(!video) throw new Error("공개 영상 정보를 조회할 수 없습니다.");
  metadata={collectedAt:new Date().toISOString(),videoId,video,channel:null,category:null,warnings:[]};
  const s=video.snippet||{}, st=video.statistics||{};
  $("videoTitle").textContent=s.title||videoId;
  $("videoSummary").textContent=(s.channelTitle||"")+" · 조회수 "+(st.viewCount??"미공개")+" · 댓글 "+(st.commentCount??"미공개");
  $("videoPreview").hidden=false;
  for(const [field,endpoint,params] of [
    ["channel","channels",{part:"snippet,statistics,contentDetails,brandingSettings,topicDetails,status,localizations",id:s.channelId}],
    ["category","videoCategories",{part:"snippet",id:s.categoryId,hl:"ko"}]
  ]) {
    if(!params.id) continue;
    try {const d=await api(endpoint,params,key);metadata[field]=d.items?.[0]||null;if(!metadata[field])metadata.warnings.push(field+" 정보 없음");}
    catch(e){if(e.name==="AbortError")throw e;metadata.warnings.push(field+" 조회 실패: "+errorText(e));}
  }
}
function snapshot(){return {...metadata,finishedAt:new Date().toISOString(),collectionState,counts:{topLevel:topCount,replies:replyCount,total:rows.length,apiRequests:requests},captionsCollected:false};}
function downloadText(name,content,type){const u=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement("a");a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);}
function infoMarkdown(){
 const m=snapshot(),v=m.video,s=v.snippet||{},t=v.statistics||{},d=v.contentDetails||{},c=m.channel?.snippet||{},cs=m.channel?.statistics||{};
 const val=x=>x===undefined||x===null||x===""?"미공개/미확인":String(x);
 return ["# 영상 정보", "", "- 영상 ID: "+videoId,"- URL: https://www.youtube.com/watch?v="+videoId,"- 수집 시작: "+m.collectedAt,"- 수집 상태: "+m.collectionState,"- 제목: "+val(s.title),"- 채널: "+val(s.channelTitle),"- 채널 ID: "+val(s.channelId),"- 게시일: "+val(s.publishedAt),"- 길이(ISO 8601): "+val(d.duration),"- 조회수: "+val(t.viewCount),"- 좋아요: "+val(t.likeCount),"- API 표시 댓글 수: "+val(t.commentCount),"- 실제 수집 댓글: "+m.counts.total+" (일반 "+topCount+", 답글 "+replyCount+")","- 카테고리: "+val(m.category?.snippet?.title||s.categoryId),"- 태그: "+val(s.tags?.join(", ")),"- 기본 언어: "+val(s.defaultLanguage),"- 음성 언어: "+val(s.defaultAudioLanguage),"- 자막 존재 표시: "+val(d.caption),"- 자막 원문: 미수집","- 썸네일 URL: "+val(s.thumbnails?.maxres?.url||s.thumbnails?.high?.url||s.thumbnails?.default?.url),"","## 채널 정보","- 채널 개설일: "+val(c.publishedAt),"- 구독자: "+val(cs.hiddenSubscriberCount?null:cs.subscriberCount),"- 전체 조회수: "+val(cs.viewCount),"- 영상 수: "+val(cs.videoCount),"- 국가: "+val(c.country),"","## 영상 설명",val(s.description),"","## 채널 설명",val(c.description),"","## 수집 한계","API에서 제공되는 공개 정보만 수집. 표시 댓글 수와 수집량은 다를 수 있음. 자막 원문 및 영상 파일 미수집.",...m.warnings].join("\n");
}
$("saveInfo").addEventListener("click",()=>{if(metadata)downloadText(videoId+"_영상정보.md",infoMarkdown(),"text/markdown;charset=utf-8");});
$("saveRaw").addEventListener("click",()=>{if(metadata)downloadText(videoId+"_메타데이터.json",JSON.stringify(snapshot(),null,2),"application/json;charset=utf-8");});
window.InsightCollectorTest={getVideoId,HEADERS};