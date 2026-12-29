/** What a plane's skin looks like, 1024 × 1024, about 3.8 m round the hull by 2 m along it: plates with thin seams, rows of rivets, a few little covers. */
export function drawPlaneSkin(g: CanvasRenderingContext2D) {
  const S = 1024;
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  g.fillStyle = "#b6b9bd";
  g.fillRect(0, 0, S, S);
  const seam = "rgba(40,44,50,0.34)";
  const rivet = "rgba(40,44,50,0.2)";
  const row = S / 4;
  for (let j = 0; j < 4; j++) {
    const n = j % 2 ? 2 : 3;
    const w = S / n;
    for (let i = 0; i < n; i++) {
      const x = i * w;
      const y = j * row;
      const t = next() - 0.5;
      g.fillStyle =
        t > 0 ? `rgba(255,255,255,${t * 0.07})` : `rgba(0,0,0,${-t * 0.06})`;
      g.fillRect(x, y, w, row);
      g.fillStyle = rivet;
      for (let k = 8; k < row; k += 12) g.fillRect(x + 7, y + k, 2, 2);
      g.fillStyle = seam;
      g.fillRect(x, y, 2, row);
      if (next() < 0.35) {
        const cw = 40 + next() * 40;
        const ch = 28 + next() * 30;
        g.strokeStyle = seam;
        g.lineWidth = 1.5;
        g.beginPath();
        g.roundRect(x + w * 0.3, y + row * 0.35, cw, ch, 8);
        g.stroke();
      }
    }
    g.fillStyle = rivet;
    for (let x = 6; x < S; x += 12) g.fillRect(x, j * row + 7, 2, 2);
    g.fillStyle = seam;
    g.fillRect(0, j * row, S, 2);
  }
}
