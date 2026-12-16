import { createContext, useContext, useMemo } from 'react';
import { useWindowDimensions } from 'react-native';

interface ViewportContextValue {
  /** Effective mobile container width (clamped when inside web phone frame) */
  frameWidth: number;
  /** Effective mobile container height */
  frameHeight: number;
  /** True when rendered inside the desktop/tablet web mobile device frame */
  isFramedWeb: boolean;
}

const ViewportContext = createContext<ViewportContextValue | null>(null);

export const ViewportProvider = ViewportContext.Provider;

export interface ResponsiveMetrics {
  width: number;
  height: number;
  isFramedWeb: boolean;
  /** Very compact phones (< 365px, e.g. iPhone SE / small Android) */
  isCompact: boolean;
  /** Standard phones (365px - 439px) */
  isStandardPhone: boolean;
  /** Wide tablet / full-width web (>= 640px) */
  isWide: boolean;
  /** Fluid screen horizontal padding */
  horizontalPadding: number;
  /** Fluid grid gap */
  gridGap: number;
  /** Recommended content max width when in full-width mode */
  contentMaxWidth: number;
}

export function useResponsiveLayout(): ResponsiveMetrics {
  const win = useWindowDimensions();
  const ctx = useContext(ViewportContext);

  const width = ctx ? ctx.frameWidth : win.width || 390;
  const height = ctx ? ctx.frameHeight : win.height || 844;
  const isFramedWeb = Boolean(ctx?.isFramedWeb);

  return useMemo(() => {
    const isCompact = width < 365;
    const isWide = width >= 640;
    const isStandardPhone = !isCompact && !isWide;
    const horizontalPadding = isCompact ? 14 : isWide ? 24 : 18;
    const gridGap = isCompact ? 10 : 12;

    return {
      width,
      height,
      isFramedWeb,
      isCompact,
      isStandardPhone,
      isWide,
      horizontalPadding,
      gridGap,
      contentMaxWidth: 540,
    };
  }, [width, height, isFramedWeb]);
}
