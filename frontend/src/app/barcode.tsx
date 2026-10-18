/** Code 128 (set B) barcode as inline SVG — readable by standard lab and pharmacy scanners. */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132',
  '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212',
  '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311',
  '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321',
  '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212',
  '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113',
  '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]

export function Barcode({ value, height = 34, module = 1.4, showText = true }: { value: string; height?: number; module?: number; showText?: boolean }) {
  const text = value.replace(/[^\x20-\x7e]/g, '')
  const codes = [104, ...[...text].map(c => c.charCodeAt(0) - 32)]
  const check = codes.reduce((s, c, i) => s + c * (i === 0 ? 1 : i), 0) % 103
  const seq = [...codes, check, 106].map(c => PATTERNS[c]).join('')
  const bars: { x: number; w: number }[] = []
  let x = 10 * module // quiet zone
  ;[...seq].forEach((d, i) => {
    const w = Number(d) * module
    if (i % 2 === 0) bars.push({ x, w })
    x += w
  })
  const width = x + 10 * module
  return (
    <svg width={width} height={height + (showText ? 12 : 0)} viewBox={`0 0 ${width} ${height + (showText ? 12 : 0)}`} style={{ maxWidth: '100%' }}>
      <rect width={width} height={height + (showText ? 12 : 0)} fill="#fff" />
      {bars.map((b, i) => <rect key={i} x={b.x} y={0} width={b.w} height={height} fill="#000" />)}
      {showText && <text x={width / 2} y={height + 10} textAnchor="middle" fontSize="9" fontFamily="monospace" fill="#000">{text}</text>}
    </svg>
  )
}
