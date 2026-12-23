/* Returning-visitor cookie + cookie notice, shared by all pages.
   - The recognition cookie (athenai_v) is first-party, holds a random id (no personal details) and is set only after "אישור".
   - Visitor.chatInfo() / Visitor.id() are read by the chat and the lead forms, so a conversation or a lead can be tied
     to the same visitor's earlier visits. Without consent the id is empty and only the current visit is described. */
(function(){
  var COOKIE = "athenai_v", CHOICE = "athenai_consent", DAYS = 180, VISIT_GAP = 30 * 60 * 1000, MAX_PAGES = 8, DIRECT = "כניסה ישירה";

  function read(name){
    var m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
    try{ return m ? decodeURIComponent(m[1]) : ""; }catch(x){ return ""; }
  }
  function write(name, value, days){
    document.cookie = name + "=" + encodeURIComponent(value) + "; Max-Age=" + (days * 86400) + "; Path=/; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "");
  }
  function newId(){
    var a = new Uint8Array(12); crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function(b){ return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  /* Where this page view came from. Empty when the visitor just moved between our own pages. */
  function source(){
    var q = new URLSearchParams(location.search), host = "";
    var ad = q.get("gclid") || q.get("gbraid") || q.get("wbraid");
    var extra = [q.get("utm_campaign"), q.get("utm_term")].filter(Boolean).join(", ");
    if(ad) return ("מודעה בגוגל" + (extra ? " (" + extra + ")" : "")).slice(0, 120);
    if(q.get("utm_source")) return (q.get("utm_source") + (extra ? " (" + extra + ")" : "")).slice(0, 120);
    try{ host = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, "") : ""; }catch(x){}
    if(!host) return DIRECT;
    if(host === location.hostname.replace(/^www\./, "")) return "";
    if(/(^|\.)google\./.test(host)) return "חיפוש בגוגל";
    if(/instagram\.com$/.test(host)) return "אינסטגרם";
    if(/facebook\.com$/.test(host)) return "פייסבוק";
    return host.slice(0, 120);
  }

  var src = source(), page = location.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/", state = null;

  function load(){
    try{ var s = JSON.parse(read(COOKIE)); if(s && /^[a-f0-9]{24}$/.test(s.id)) return s; }catch(x){}
    return null;
  }
  /* Count the visit (a new one after 30 quiet minutes) and remember the page. */
  function remember(){
    var now = Date.now(), s = load();
    if(!s) s = { id: newId(), n: 1, first: now, src: src || DIRECT, pages: [] };
    else if(now - (s.last || 0) > VISIT_GAP){ s.n = (s.n || 1) + 1; s.src = src || DIRECT; }
    s.last = now;
    s.pages = (s.pages || []).filter(function(p){ return p !== page; }).concat(page).slice(-MAX_PAGES);
    write(COOKIE, JSON.stringify(s), DAYS);
    state = s;
  }

  var convId = "";
  window.Visitor = {
    id: function(){ return state ? state.id : ""; },
    /* first = true starts a new conversation record */
    chatInfo: function(first){
      if(first || !convId) convId = newId();
      var o = { conversation: convId, source: (src && src !== DIRECT) || !state ? src : state.src || src, id: "", visits: 0, first: 0, pages: [] };
      if(state){ o.id = state.id; o.visits = state.n; o.first = state.first; o.pages = state.pages; }
      return o;
    },
    settings: function(){ show(); }
  };

  /* ---- notice ---- */
  var bar = null;
  var CSS = ".ck{position:fixed;z-index:45;inset-inline:0;bottom:0;background:#fff;color:#101936;border-top:1px solid #d5dae6;box-shadow:0 -8px 30px rgba(16,25,54,.12);font:400 15px/1.5 Heebo,Rubik,'Segoe UI',Arial,sans-serif;padding:12px 16px}" +
    ".ck-in{max-width:1080px;margin:0 auto;display:flex;align-items:center;gap:12px 20px;flex-wrap:wrap}.ck p{margin:0;flex:1 1 320px;color:#3d4660}.ck a{color:#2a48c8}" +
    ".ck-b{display:flex;gap:8px}.ck button{min-height:44px;min-width:96px;padding:0 18px;border-radius:10px;font:700 15px Heebo,Rubik,'Segoe UI',Arial,sans-serif;cursor:pointer;background:#fff;color:#101936;border:1px solid #101936}" +
    ".ck button.ck-y{background:#2a48c8;border-color:#2a48c8;color:#fff}.ck button:focus-visible,.ck a:focus-visible{outline:3px solid #101936;outline-offset:2px}" +
    ".ck-on .wa-float,.ck-on .chat-launch{bottom:calc(var(--ck-h,0px) + 14px)}.ck-on .chat-teaser{bottom:calc(var(--ck-h,0px) + 82px)}" +
    "@media (min-width:601px){.ck-on .chat-pop{bottom:calc(var(--ck-h,0px) + 84px);height:min(600px,calc(100dvh - var(--ck-h,0px) - 104px))}}" +
    "@media (max-width:600px){.ck{font-size:14px}.ck-b{width:100%}.ck-b button{flex:1}.ck-on:has(.chat-pop:not([hidden])) .ck{display:none}}";
  function size(){ if(bar) document.body.style.setProperty("--ck-h", bar.offsetHeight + "px"); }
  function hide(){ if(!bar) return; bar.remove(); bar = null; document.body.classList.remove("ck-on"); removeEventListener("resize", size); }
  function choose(yes){
    write(CHOICE, yes ? "yes" : "no", DAYS);
    if(yes) remember(); else { write(COOKIE, "", 0); state = null; }
    hide();
  }
  function show(){
    if(bar) return;
    if(!document.getElementById("ck-css")){ var st = document.createElement("style"); st.id = "ck-css"; st.textContent = CSS; document.head.appendChild(st); }
    bar = document.createElement("section");
    bar.className = "ck"; bar.setAttribute("aria-label", "הודעה על עוגיות");
    bar.innerHTML = '<div class="ck-in"><p><span data-en="May we use a cookie to recognize you when you come back, and link your visits to your chats and inquiries?">אפשר להשתמש בעוגייה (Cookie) כדי לזהות אתכם בביקור הבא ולקשר בין הביקורים, השיחות בצ\'אט והפניות שלכם?</span> <a href="/privacy.html" data-en="Privacy policy">מדיניות פרטיות</a></p>' +
      '<div class="ck-b"><button type="button" class="ck-y" data-en="Accept">אישור</button><button type="button" class="ck-n" data-en="No thanks">לא תודה</button></div></div>';
    document.body.appendChild(bar);
    if(document.documentElement.lang === "en") bar.querySelectorAll("[data-en]").forEach(function(el){ el.setAttribute("data-he", el.textContent); el.textContent = el.getAttribute("data-en"); });
    document.body.classList.add("ck-on"); size(); addEventListener("resize", size);
    bar.querySelector(".ck-y").addEventListener("click", function(){ choose(true); });
    bar.querySelector(".ck-n").addEventListener("click", function(){ choose(false); });
  }

  var choice = read(CHOICE);
  if(choice === "yes") remember();
  else if(!choice && !document.querySelector("[data-cookie-settings]")) show();
  document.addEventListener("click", function(e){ if(e.target.closest && e.target.closest("[data-cookie-settings]")) show(); });
})();
