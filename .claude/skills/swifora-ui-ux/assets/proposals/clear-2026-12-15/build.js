// Builds day + night boards in the approved «واضح وكبير + هوية سويفورا» style.
// Usage: node build.js <boards.js>  (boards.js exports [{file, title, desc, phones:[{label, body, nav}]}])
const fs = require('fs');
const path = require('path');
const boards = require(path.resolve(process.argv[2]));
const out = path.join(__dirname, 'project');

const I = {
  home: '<path d="M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  box: '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  list: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M16 12h2"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.5 7.2L4 21l1.8-5.5A8 8 0 1 1 21 12z"/>',
};
const NAVS = {
  customer: [['home', 'الرئيسية'], ['box', 'طلباتي'], ['bell', 'الإشعارات'], ['user', 'حسابي']],
  driver: [['home', 'الرئيسية'], ['list', 'الطلبات'], ['wallet', 'الأرباح'], ['user', 'حسابي']],
  store: [['home', 'الرئيسية'], ['list', 'الطلبات'], ['bell', 'الإشعارات'], ['user', 'حسابي']],
};
function nav(spec) {
  if (!spec) return '';
  const [role, on] = spec;
  return '<nav class="nav">' + NAVS[role].map(([ic, t], i) =>
    `<a${i === on ? ' class="on"' : ''} href="#"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${i === on ? 2.2 : 2}" aria-hidden="true">${I[ic]}</svg>${t}</a>`).join('') + '</nav>';
}

const CSS = `body{margin:0}
.ph{width:390px;height:844px;border-radius:44px;overflow:hidden;position:relative;box-sizing:border-box;background:#FDFDFD;color:#0B1C29;border:1px solid #D4DCE1}
.ph svg{flex-shrink:0}
.in{padding:28px 22px 0;display:flex;flex-direction:column;gap:14px}
.nav{position:absolute;left:0;right:0;bottom:0;height:84px;background:#FCFCFC;border-top:1px solid #D4DCE1;display:flex;justify-content:space-around;align-items:center}
.nav a{display:flex;flex-direction:column;align-items:center;gap:5px;font-size:13px;font-weight:700;color:#4A5B67;text-decoration:none;min-width:70px;padding:6px 0;border-radius:14px}
.nav a.on{color:#00606A;background:#E3F2F3}
.row{display:flex;align-items:center;gap:14px;padding:14px 0;border-bottom:1px solid #E4EAED}
.row:last-child{border-bottom:none}
.ic{width:48px;height:48px;border-radius:14px;background:#EFF4F6;display:flex;align-items:center;justify-content:center;color:#00606A;font-weight:800;font-size:20px}
.cd{background:#FEFEFE;border:1px solid #D4DCE1;border-radius:20px}
.p16{padding:16px}
.col{display:flex;flex-direction:column;gap:10px}
.sp{display:flex;justify-content:space-between;align-items:center;gap:10px}
.h1{font-size:24px;font-weight:800}
.h2{font-size:20px;font-weight:800}
.t18{font-size:18px;font-weight:700}
.t17{font-size:17px}
.mut{font-size:15px;color:#4A5B67}
.gold{color:#8A5410;font-weight:800}
.ok{color:#1B6E46;font-weight:700}
.teal{color:#00606A}
.btn{height:58px;border-radius:16px;border:none;background:#00707A;color:#FFFFFF;font-size:18px;font-weight:800;display:flex;align-items:center;justify-content:center;gap:8px;width:100%}
.btn2{height:58px;border-radius:16px;border:2px solid #00707A;background:#FEFEFE;color:#00606A;font-size:17px;font-weight:800;display:flex;align-items:center;justify-content:center;gap:8px;width:100%}
.btn3{height:58px;border-radius:16px;border:2px solid #A9B6BE;background:#FEFEFE;color:#0B1C29;font-size:16px;font-weight:700;display:flex;align-items:center;justify-content:center}
.sm{height:48px;font-size:16px;width:auto;padding:0 16px;border-radius:14px}
.chip{display:inline-block;font-size:13px;font-weight:800;border-radius:999px;padding:4px 11px;background:#F2C478;color:#3A2604}
.chipok{display:inline-block;font-size:13px;font-weight:800;border-radius:999px;padding:4px 11px;background:#E6F3EC;color:#1B6E46}
.chipt{display:inline-block;font-size:13px;font-weight:800;border-radius:999px;padding:4px 11px;background:#E3F2F3;color:#00606A}
.fl{display:flex;flex-direction:column;gap:6px}
.fl label{font-size:15px;font-weight:700}
.fi{height:56px;border-radius:16px;border:1px solid #A9B6BE;background:#FEFEFE;display:flex;align-items:center;gap:10px;padding:0 16px;font-size:17px;color:#4A5B67;box-sizing:border-box}
.fi.on{border:2px solid #00707A;color:#0B1C29}
.seg{display:flex;background:#EFF4F6;border-radius:16px;padding:4px}
.seg span{flex:1;height:46px;border-radius:12px;color:#4A5B67;font-size:15px;font-weight:700;display:flex;align-items:center;justify-content:center}
.seg span.on{background:#00707A;color:#FFFFFF;font-weight:800}
.top{display:flex;align-items:center;gap:12px}
.back{width:48px;height:48px;border-radius:14px;border:1px solid #D4DCE1;background:#FEFEFE;font-size:22px;color:#0B1C29;display:flex;align-items:center;justify-content:center;box-sizing:border-box}
.logo{width:42px;height:42px;border-radius:13px;background:#00707A;color:#FFFFFF;font-weight:800;font-size:21px;display:flex;align-items:center;justify-content:center}
.hero{background:#E3F2F3;border-radius:22px;padding:18px}
.goldbox{background:#FBF0DC;border-radius:20px;padding:16px}
.okbox{background:#E6F3EC;border-radius:20px;padding:16px}
.bub{max-width:76%;padding:12px 14px;border-radius:18px;font-size:17px;line-height:1.5}
.me{align-self:flex-start;background:#00707A;color:#FFFFFF;border-bottom-left-radius:6px}
.them{align-self:flex-end;background:#EFF4F6;color:#0B1C29;border-bottom-right-radius:6px}
.sw{width:58px;height:34px;border-radius:999px;background:#1B6E46;position:relative;flex-shrink:0}
.sw::after{content:"";position:absolute;top:4px;left:4px;width:26px;height:26px;border-radius:50%;background:#FFFFFF}
.sw.off{background:#A9B6BE}.sw.off::after{left:auto;right:4px}
.lbl{font-size:15px;font-weight:700;color:#4A5B67;margin:0 0 12px}
button{font-family:inherit}`;

// Night: map each day colour to its night pair (approved 2026-12-15).
const MAP = {'#FDFDFD':'#061624','#FEFEFE':'#102838','#FCFCFC':'#0B1E2D','#FFFFFF':'#002530','#0B1C29':'#F5FAFC','#4A5B67':'#B3C8D2','#D4DCE1':'#2A4A5E','#E4EAED':'#1C3648','#00707A':'#0BCBD0','#00606A':'#0BCBD0','#E3F2F3':'#0E3140','#EFF4F6':'#173342','#FBF0DC':'#3A2A10','#8A5410':'#E9B35B','#F2C478':'#E9B35B','#3A2604':'#2A1C05','#1B6E46':'#4FE3B5','#E6F3EC':'#0B3A33','#2E4A3C':'#B9E8D5','#A9B6BE':'#4A6577','#EEF2F4':'#03101B','#B3261E':'#FF8A80','#FCE8E6':'#3A1512'};
// White text on teal stays readable at night only as dark text on bright teal: handled because #FFFFFF→#002530.
function night(s) {
  const re = new RegExp(Object.keys(MAP).join('|'), 'gi');
  return s.replace(re, m => MAP[m.toUpperCase()]);
}

function page(b, mode) {
  const label = mode === 'day' ? 'النهاري' : 'الليلي';
  const phones = b.phones.map(p => `<div>\n<p class="lbl">${p.label}</p>\n<div class="ph">\n${p.body}\n${nav(p.nav)}\n</div>\n</div>`).join('\n\n');
  let html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<title>${b.title} • ${label}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link href="https://fonts.googleapis.com/css2?family=Almarai:wght@400;700;800&display=swap" rel="stylesheet">
<style>
${CSS}
</style>
</helmet>
<div style="width:1800px;height:1130px;box-sizing:border-box;padding:48px;background:#EEF2F4;font-family:'Almarai',sans-serif;direction:rtl;display:flex;flex-direction:column;gap:28px">
<div style="display:flex;justify-content:space-between;align-items:flex-end;gap:32px">
<div style="display:flex;flex-direction:column;gap:8px">
<h1 style="margin:0;font-size:40px;color:#0B1C29;font-weight:800">${b.title} • ${label}</h1>
<p style="margin:0;font-size:17px;color:#4A5B67;max-width:1100px;line-height:1.6">${b.desc}</p>
</div>
<div style="display:flex;gap:10px;align-items:center">
<span style="padding:8px 14px;border-radius:999px;background:#E6F3EC;color:#1B6E46;font-size:14px;font-weight:700">معتمد • 15 كانون الأول 2026</span>
</div>
</div>
<div style="display:flex;gap:48px">

${phones}

</div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":1800,"height":1130}}'>
class Component extends DCLogic {
renderVals() { return {}; }
}
</script>
</body>
</html>
`;
  if (mode === 'night') html = night(html);
  return html;
}

const made = [];
for (const b of boards) {
  for (const mode of ['day', 'night']) {
    const f = `${b.file}${mode === 'day' ? 'Day' : 'Night'}.dc.html`;
    fs.writeFileSync(path.join(out, f), page(b, mode));
    made.push(f);
  }
}
console.log(made.join('\n'));
