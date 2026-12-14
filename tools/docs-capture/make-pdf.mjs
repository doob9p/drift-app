// Builds demo.pdf (fictional product brief) with headless Chrome.
import puppeteer from "puppeteer-core";
const page = (n, title, rows) => `<section style="page-break-after:always;padding:56px 64px;height:1000px;box-sizing:border-box;font-family:'Apple SD Gothic Neo',sans-serif;color:#1d2433">
<div style="font-size:12px;color:#8a93a6;letter-spacing:.08em">NOVA 분석 · 2026 Q4 ${n}/3</div>
<h1 style="font-size:30px;margin:14px 0 22px">${title}</h1>${rows}</section>`;
const html = `<html><body style="margin:0">
${page(1, "분기 성과 요약", `<p style="font-size:15px;line-height:1.8">이번 분기 활성 사용자는 전 분기 대비 <b>18%</b> 늘었고, 결제 전환율은 <b>3.4%</b>를 기록했습니다.</p>
<table style="width:100%;border-collapse:collapse;margin-top:24px;font-size:14px"><tr style="background:#eef2f9"><th align=left style="padding:10px">지표</th><th>Q3</th><th>Q4</th></tr>
<tr><td style="padding:10px">활성 사용자</td><td align=center>42,100</td><td align=center>49,700</td></tr>
<tr><td style="padding:10px">결제 전환율</td><td align=center>2.9%</td><td align=center>3.4%</td></tr>
<tr><td style="padding:10px">이탈률</td><td align=center>6.1%</td><td align=center>5.2%</td></tr></table>`)}
${page(2, "주요 리스크", `<ul style="font-size:15px;line-height:2"><li>스테이징 배포 지연으로 12월 출시 일정이 1주 밀릴 수 있음</li><li>결제 API 타임아웃 재발 가능성 (재시도 간격 고정)</li><li>모바일 결제 화면 레이아웃 이슈 (360px 이하)</li></ul>`)}
${page(3, "다음 분기 계획", `<p style="font-size:15px;line-height:1.8">1월에는 결제 안정화와 온보딩 개선에 집중하고, 2월부터 팀 단위 요금제를 시범 운영합니다.</p>`)}
</body></html>`;
const b = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const p = await b.newPage();
await p.setContent(html);
await p.pdf({ path: new URL("./demo.pdf", import.meta.url).pathname, width: "794px", height: "1000px", printBackground: true });
await b.close();
