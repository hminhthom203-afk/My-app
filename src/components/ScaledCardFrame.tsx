import React, { useLayoutEffect, useRef, useState } from 'react';

interface ScaledCardFrameProps {
  enabled: boolean;
  baseWidth?: number;
  children: React.ReactNode;
}

export const ScaledCardFrame: React.FC<ScaledCardFrameProps> = ({
  enabled,
  baseWidth = 305,
  children,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const [innerHeight, setInnerHeight] = useState<number | null>(null);

  const isScaledDown = enabled && scale < 0.999;

  useLayoutEffect(() => {
    if (!enabled) {
      setScale(1);
      setInnerHeight(null);
      return;
    }

    const wrapper = wrapperRef.current;
    const inner = innerRef.current;
    if (!wrapper || !inner) return;

    const measure = () => {
      const availableWidth = wrapper.clientWidth;
      const nextScale = availableWidth > 0 ? Math.min(1, availableWidth / baseWidth) : 1;
      const nextHeight = inner.offsetHeight;
      setScale((prev) => (Math.abs(prev - nextScale) > 0.001 ? nextScale : prev));
      if (nextHeight > 0) {
        setInnerHeight((prev) => (prev !== nextHeight ? nextHeight : prev));
      }
    };

    measure();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }

    const ro = new ResizeObserver(measure);
    ro.observe(wrapper);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [enabled, baseWidth, isScaledDown]);

  if (!enabled) {
    return <>{children}</>;
  }

  return (
    <div
      ref={wrapperRef}
      className={isScaledDown ? 'relative w-full' : 'relative h-full w-full'}
      style={
        isScaledDown && innerHeight !== null
          ? { height: `${innerHeight * scale}px` }
          : undefined
      }
    >
      <div
        ref={innerRef}
        className={isScaledDown ? 'absolute top-0 left-0' : 'mx-auto h-full w-full max-w-[305px]'}
        style={
          isScaledDown
            ? {
                width: `${baseWidth}px`,
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
              }
            : undefined
        }
      >
        {children}
      </div>
    </div>
  );
};
