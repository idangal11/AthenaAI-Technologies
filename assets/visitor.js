/* Returning-visitor cookie + cookie notice + activity data, shared by all pages.
   - The recognition cookie (athenai_v) is first-party, holds a random id (no personal details) and is set only after "אישור".
   - Visitor.chatInfo() / Visitor.id() are read by the chat and the lead forms, so a conversation or a lead can be tied
     to the same visitor's earlier visits. Without consent the id is empty and only the current visit is described.
   - After "אישור" only: visits, WhatsApp / phone clicks and form starts are reported to the owner's sheet (field names,
     never what was typed), and Microsoft Clarity records the visit. Chats and forms are masked in the recordings.
   - Ads can add ?kw={keyword}&mt={matchtype}&cid={campaignid}&agid={adgroupid} to the address; utm_term also works. */
(function(){
  var COOKIE = "athenai_v", CHOICE = "athenai_consent", DAYS = 180, VISIT_GAP = 30 * 60 * 1000, MAX_PAGES = 8, DIRECT = "כניסה ישירה";
  /* Project id from clarity.microsoft.com. Empty = no recordings. */
  var CLARITY_ID = "";
  /* "yes" was given to an earlier notice that covered only the recognition cookie, so those visitors are asked again. */
  var YES = "yes2";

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
    var extra = q.get("utm_campaign");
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

  /* The ad behind this page view: matched keyword, campaign details and Google's click id. Null when it is not an ad click. */
  function adClick(){
    var q = new URLSearchParams(location.search), M = { e: "מדויקת", p: "ביטוי", b: "רחבה" };
    var click = (q.get("gclid") || q.get("gbraid") || q.get("wbraid") || "").slice(0, 120), kw = (q.get("kw") || q.get("utm_term") || "").slice(0, 60);
    if(!click && !kw) return null;
    var ad = [["קמפיין", q.get("cid") || q.get("utm_campaign")], ["קבוצה", q.get("agid")], ["התאמה", M[q.get("mt")]]]
      .filter(function(x){ return x[1]; }).map(function(x){ return x[0] + " " + x[1]; }).join(", ").slice(0, 100);
    return { kw: kw, ad: ad, click: click };
  }

  var src = source(), ad = adClick(), isNew = false, page = location.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/", state = null;

  function load(){
    try{ var s = JSON.parse(read(COOKIE)); if(s && /^[a-f0-9]{24}$/.test(s.id)) return s; }catch(x){}
    return null;
  }
  /* Count the visit (a new one after 30 quiet minutes) and remember the page. */
  function remember(){
    var now = Date.now(), s = load();
    isNew = !s || now - (s.last || 0) > VISIT_GAP;
    if(!s) s = { id: newId(), n: 1, first: now, src: src || DIRECT, src1: src || DIRECT, pages: [] };
    else if(isNew){ s.n = (s.n || 1) + 1; s.src = src || DIRECT; }
    if(ad) s.ad = ad; // the last ad clicked stays known on later, direct visits
    s.last = now;
    s.pages = (s.pages || []).filter(function(p){ return p !== page; }).concat(page).slice(-MAX_PAGES);
    write(COOKIE, JSON.stringify(s), DAYS);
    state = s;
  }

  function lastAd(){ return ad || (state && state.ad) || { kw: "", ad: "", click: "" }; }
  function from(){ return (src && src !== DIRECT) || !state ? src : state.src || src; }

  var convId = "", view = newId();
  window.Visitor = {
    id: function(){ return state ? state.id : ""; },
    /* first = true starts a new conversation record */
    chatInfo: function(first){
      if(first || !convId) convId = newId();
      var a = lastAd(), o = { conversation: convId, source: from(), keyword: a.kw, ad: a.ad, id: "", visits: 0, first: 0, pages: [] };
      if(state){ o.id = state.id; o.visits = state.n; o.first = state.first; o.pages = state.pages; }
      return o;
    },
    /* Adds where the visitor came from to a lead form that is about to be sent. The click id is an identifier, so it needs consent. */
    leadInfo: function(data){
      var a = lastAd();
      data.append("source", from()); data.append("first_source", (state && state.src1) || ""); data.append("keyword", a.kw); data.append("ad", a.ad);
      data.append("click", state ? a.click : "");
    },
    /* Called by each page's track(): whatsapp_click, phone_click, lead_form_submit. */
    event: function(name, extra){
      extra = extra || {};
      if(name === "lead_form_submit"){ var k = extra.form_location === "hero" ? "qform" : "form"; if(forms[k]) forms[k].sent = true; report(name, k, k); }
      else report(name, extra.link_location || "");
    },
    settings: function(){ show(); }
  };

  /* ---- activity, after consent only ---- */
  var forms = {};
  function report(name, detail, form){
    if(!state || read(CHOICE) !== YES || !window.LEAD_ENDPOINT || !navigator.sendBeacon) return;
    var a = lastAd(), d = new URLSearchParams();
    d.append("kind", "event"); d.append("event", name); d.append("detail", detail || ""); d.append("page", page); d.append("view", form ? view + "-" + form : "");
    d.append("visitor", state.id); d.append("visits", state.n); d.append("source", from()); d.append("keyword", a.kw);
    d.append("device", /iPad|Tablet/i.test(navigator.userAgent) ? "טאבלט" : /Mobi|Android|iPhone/i.test(navigator.userAgent) ? "טלפון" : "מחשב");
    try{ navigator.sendBeacon(window.LEAD_ENDPOINT, d); }catch(x){}
  }
  /* Remember the last field a visitor touched in each form. Only the field's name, never its value. */
  function touched(e){
    var f = e.target.form; if(!f || !/^q?form$/.test(f.id) || !/^(name|phone|pkg)$/.test(e.target.name)) return;
    var s = forms[f.id] = forms[f.id] || {};
    if(s.field !== e.target.name){ s.field = e.target.name; s.told = false; }
  }
  document.addEventListener("focusin", touched);
  document.addEventListener("change", touched);
  /* Leaving with a started form. If the visitor comes back and sends it, lead_form_submit replaces this record. */
  function leaving(){
    Object.keys(forms).forEach(function(k){ var s = forms[k]; if(!s.sent && !s.told && s.field && state){ s.told = true; report("form_abandon", s.field, k); } });
  }
  document.addEventListener("visibilitychange", function(){ if(document.visibilityState === "hidden") leaving(); });
  addEventListener("pagehide", leaving);

  function clarityOn(){
    if(!CLARITY_ID || window.clarity) return;
    document.querySelectorAll(".chat-body, form").forEach(function(el){ el.setAttribute("data-clarity-mask", "true"); });
    window.clarity = function(){ (window.clarity.q = window.clarity.q || []).push(arguments); };
    window.clarity("consentv2", { ad_Storage: "denied", analytics_Storage: "granted" });
    var s = document.createElement("script"); s.async = true; s.src = "https://www.clarity.ms/tag/" + CLARITY_ID; document.head.appendChild(s);
  }
  /* LEAD_ENDPOINT is defined by the page's own script, which runs after this file. */
  function start(){
    function go(){ if(isNew) report("visit", ""); isNew = false; clarityOn(); }
    if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
  }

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
    write(CHOICE, yes ? YES : "no", DAYS);
    if(yes){ remember(); start(); hide(); return; }
    write(COOKIE, "", 0); state = null;
    hide();
    if(window.clarity){ // stop the recording: remove Clarity's cookies and reload without it
      window.clarity("consentv2", { ad_Storage: "denied", analytics_Storage: "denied" });
      ["_clck", "_clsk"].forEach(function(n){ write(n, "", 0); document.cookie = n + "=; Max-Age=0; Path=/; Domain=." + location.hostname; });
      location.reload();
    }
  }
  function show(){
    if(bar) return;
    if(!document.getElementById("ck-css")){ var st = document.createElement("style"); st.id = "ck-css"; st.textContent = CSS; document.head.appendChild(st); }
    bar = document.createElement("section");
    bar.className = "ck"; bar.setAttribute("aria-label", "הודעה על עוגיות");
    bar.innerHTML = '<div class="ck-in"><p><span data-en="May we use cookies to link your visits and inquiries, and to record how you use the site (with Microsoft Clarity)?">אפשר להשתמש בעוגיות כדי לקשר בין הביקורים והפניות שלכם, ולהקליט את השימוש באתר (בעזרת Microsoft Clarity)?</span> <a href="/privacy.html" data-en="Privacy policy">מדיניות פרטיות</a></p>' +
      '<div class="ck-b"><button type="button" class="ck-y" data-en="Accept">אישור</button><button type="button" class="ck-n" data-en="No thanks">לא תודה</button></div></div>';
    document.body.appendChild(bar);
    if(document.documentElement.lang === "en") bar.querySelectorAll("[data-en]").forEach(function(el){ el.setAttribute("data-he", el.textContent); el.textContent = el.getAttribute("data-en"); });
    document.body.classList.add("ck-on"); size(); addEventListener("resize", size);
    bar.querySelector(".ck-y").addEventListener("click", function(){ choose(true); });
    bar.querySelector(".ck-n").addEventListener("click", function(){ choose(false); });
  }

  var choice = read(CHOICE);
  if(choice === YES || choice === "yes") remember();
  if(choice === YES) start();
  else if(choice !== "no" && !document.querySelector("[data-cookie-settings]")) show();
  document.addEventListener("click", function(e){ if(e.target.closest && e.target.closest("[data-cookie-settings]")) show(); });
})();
