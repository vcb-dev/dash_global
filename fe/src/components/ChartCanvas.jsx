import { memo, useEffect, useRef } from 'react';
import { destroyChart } from '../lib/charts';

function ChartCanvas({ draw, tall, className = '', style }) {
  const ref = useRef(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    let raf = 0;
    raf = requestAnimationFrame(() => {
      drawRef.current(canvas);
    });
    return () => {
      cancelAnimationFrame(raf);
      destroyChart(canvas);
    };
  }, [draw]);

  return (
    <div className={`chart-box ${tall ? 'tall' : ''} ${className}`.trim()} style={style}>
      <canvas ref={ref} />
    </div>
  );
}

export default memo(ChartCanvas);