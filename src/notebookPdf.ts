// Notebook → PDF. Each page (the Index first) is drawn onto a canvas exactly like the screen
// version and stored as a JPEG page in a small hand-written PDF file.
import { linePath, penPath } from "./components/Ink";
import { PW, PH, LINES_TOP, indexEntries, inkFor, type Book, type Mark, type NbPage, type TextBox } from "./components/NotebookPage";
import { paperOf, type Paper } from "./paper";

const SCALE = 2; // pixels per page unit: sharp enough to print
export const FONT = `"Segoe UI Variable", "Segoe UI", system-ui, sans-serif`;

function drawPaper(ctx: CanvasRenderingContext2D, p: Paper) {
  ctx.fillStyle = p.base;
  ctx.fillRect(0, 0, PW, PH);
  const s = p.step ?? 24;
  ctx.fillStyle = p.ink;
  if (p.pattern === "lines") {
    for (let y = ((LINES_TOP + s - 1) % s); y < PH; y += s) ctx.fillRect(0, y, PW, 1);
  } else if (p.pattern === "grid" || p.pattern === "smallgrid") {
    for (let x = 0; x < PW; x += s) ctx.fillRect(x, 0, 1, PH);
    for (let y = 0; y < PH; y += s) ctx.fillRect(0, y, PW, 1);
    if (p.pattern === "smallgrid") {
      ctx.fillStyle = "#9fb8d6";
      for (let x = 0; x < PW; x += s * 5) ctx.fillRect(x, 0, 1, PH);
      for (let y = 0; y < PH; y += s * 5) ctx.fillRect(0, y, PW, 1);
    }
  } else if (p.pattern === "dots") {
    for (let x = 0; x <= PW; x += s)
      for (let y = 0; y <= PH; y += s) {
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
  }
  if (p.margin) {
    ctx.fillStyle = "#f2a0a8";
    ctx.fillRect(64, 0, 1.5, PH);
  }
}

function drawMark(ctx: CanvasRenderingContext2D, m: Mark, paper: Paper) {
  const c = inkFor(m.c, paper);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = c;
  ctx.fillStyle = c;
  ctx.lineWidth = m.w;
  const [a, b] = [m.p[0], m.p[m.p.length - 1]];
  switch (m.t) {
    case "pen":
      ctx.fill(new Path2D(penPath(m.p, m.w)));
      break;
    case "highlighter":
      ctx.globalAlpha = 0.4;
      ctx.stroke(new Path2D(linePath(m.p)));
      break;
    case "line":
    case "arrow": {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      if (m.t === "arrow") {
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const h = 10 + m.w * 2.2;
        ctx.moveTo(b[0] - h * Math.cos(ang - 0.45), b[1] - h * Math.sin(ang - 0.45));
        ctx.lineTo(b[0], b[1]);
        ctx.lineTo(b[0] - h * Math.cos(ang + 0.45), b[1] - h * Math.sin(ang + 0.45));
      }
      ctx.stroke();
      break;
    }
    case "rect":
      ctx.beginPath();
      ctx.roundRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), 3);
      ctx.stroke();
      break;
    case "ellipse":
      ctx.beginPath();
      ctx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
  }
  ctx.restore();
}

/** Splits text into the lines it takes up at `width` (as the page's text boxes wrap it). */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/(\s+)/)) {
      const tryLine = line + word;
      if (ctx.measureText(tryLine).width <= width || !line.trim()) {
        line = tryLine;
        // A single word longer than the box: break it.
        while (ctx.measureText(line).width > width && line.length > 1) {
          let i = line.length - 1;
          while (i > 1 && ctx.measureText(line.slice(0, i)).width > width) i--;
          out.push(line.slice(0, i));
          line = line.slice(i);
        }
      } else {
        out.push(line.trimEnd());
        line = word.trimStart();
      }
    }
    out.push(line);
  }
  return out;
}

function drawText(ctx: CanvasRenderingContext2D, t: TextBox, paper: Paper) {
  ctx.save();
  ctx.font = `${t.level ? 700 : 400} ${t.size}px ${FONT}`;
  ctx.fillStyle = inkFor(t.c, paper);
  ctx.textBaseline = "middle";
  const lh = t.size * 1.35;
  wrap(ctx, t.text, t.w - 8).forEach((ln, i) => ctx.fillText(ln, t.x + 4, t.y + 2 + lh * i + lh / 2));
  ctx.restore();
}

function drawNumber(ctx: CanvasRenderingContext2D, n: number, paper: Paper) {
  ctx.save();
  ctx.font = `12px ${FONT}`;
  ctx.fillStyle = paper.dark ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.4)";
  ctx.textAlign = "center";
  ctx.fillText(String(n), PW / 2, PH - 18);
  ctx.restore();
}

function drawPage(ctx: CanvasRenderingContext2D, page: NbPage, num: number) {
  const paper = paperOf(page.paper);
  drawPaper(ctx, paper);
  page.marks.forEach((m) => drawMark(ctx, m, paper));
  page.texts.forEach((t) => drawText(ctx, t, paper));
  drawNumber(ctx, num, paper);
}

/** Rows of the Index sit on the ruled lines, 32 units apart. */
const INDEX_ROW = 32;
const INDEX_FIRST = LINES_TOP + INDEX_ROW;
export const INDEX_ROWS = Math.floor((PH - 60 - INDEX_FIRST) / INDEX_ROW);

function drawIndex(ctx: CanvasRenderingContext2D, book: Book, entries: ReturnType<typeof indexEntries>, first: boolean) {
  const paper = paperOf(book.indexPaper);
  drawPaper(ctx, paper);
  const ink = inkFor("auto", paper);
  ctx.fillStyle = ink;
  ctx.textBaseline = "alphabetic";
  ctx.font = `700 30px ${FONT}`;
  ctx.fillText(first ? "Index" : "Index (continued)", 84, LINES_TOP - 8);
  ctx.globalAlpha = 0.6;
  ctx.font = `14px ${FONT}`;
  ctx.fillText(book.name, 84, INDEX_FIRST - 9);
  ctx.globalAlpha = 1;
  entries.forEach((en, i) => {
    const y = INDEX_FIRST + INDEX_ROW * (i + 1) - 9;
    const x = en.level === 2 ? 106 : 84;
    ctx.font = en.level === 1 ? `600 16px ${FONT}` : `15px ${FONT}`;
    const right = PW - 36;
    const num = String(en.page);
    const numW = ctx.measureText(num).width;
    let text = en.text;
    const room = right - numW - 24 - x;
    while (text.length > 1 && ctx.measureText(text).width > room) text = text.slice(0, -2) + "…";
    ctx.fillText(text, x, y);
    ctx.textAlign = "right";
    ctx.fillText(num, right, y);
    ctx.textAlign = "left";
    // dotted leader
    ctx.globalAlpha = 0.35;
    const from = x + ctx.measureText(text).width + 8;
    for (let dx = from; dx < right - numW - 8; dx += 6) ctx.fillRect(dx, y - 2, 1.5, 1.5);
    ctx.globalAlpha = 1;
  });
}

function canvasJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? b.arrayBuffer().then((x) => resolve(new Uint8Array(x)), reject) : reject(new Error("Could not draw a page"))), "image/jpeg", 0.92),
  );
}

/** A PDF with one full-page JPEG per page. */
export function buildPdf(images: Uint8Array[], imgW: number, imgH: number, pageW: number, pageH: number): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let len = 0;
  const offsets: number[] = [];
  const push = (x: string | Uint8Array) => {
    const b = typeof x === "string" ? enc.encode(x) : x;
    parts.push(b);
    len += b.length;
  };
  const obj = (n: number, ...body: (string | Uint8Array)[]) => {
    offsets[n] = len;
    push(`${n} 0 obj\n`);
    body.forEach(push);
    push("\nendobj\n");
  };
  push("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
  const n = images.length;
  const pageObj = (i: number) => 3 + i * 3;
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Kids [${images.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${n} >>`);
  images.forEach((img, i) => {
    const p = pageObj(i);
    obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`);
    const draw = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`;
    obj(p + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    obj(
      p + 2,
      `<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>\nstream\n`,
      img,
      "\nendstream",
    );
  });
  const total = 2 + n * 3;
  const xref = len;
  push(`xref\n0 ${total + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= total; i++) push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** The whole notebook as PDF bytes: the Index (as many pages as it needs), then every page. */
export async function notebookPdf(book: Book): Promise<Uint8Array> {
  await document.fonts?.ready;
  const canvas = document.createElement("canvas");
  canvas.width = PW * SCALE;
  canvas.height = PH * SCALE;
  const ctx = canvas.getContext("2d")!;
  const images: Uint8Array[] = [];
  const page = async (draw: () => void) => {
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.clearRect(0, 0, PW, PH);
    draw();
    images.push(await canvasJpeg(canvas));
  };
  const entries = indexEntries(book);
  for (let i = 0; i === 0 || i < entries.length; i += INDEX_ROWS) {
    await page(() => drawIndex(ctx, book, entries.slice(i, i + INDEX_ROWS), i === 0));
  }
  for (let i = 0; i < book.pages.length; i++) await page(() => drawPage(ctx, book.pages[i], i + 1));
  return buildPdf(images, canvas.width, canvas.height, PW, PH);
}
