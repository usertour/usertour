// Embed component for SDK widget

import { VideoIcon } from '@usertour/icons';
import { forwardRef, useMemo } from 'react';

import {
  DEFAULT_EMBED_HEIGHT,
  DEFAULT_EMBED_SIZE,
  DEFAULT_EMBED_WIDTH,
  MARGIN_KEY_MAPPING,
} from './constants';
import { DEFAULT_EMBED_ALLOW, normalizeSafeEmbedUrl, parseSafeEmbedIframe } from './embed-iframe';
import type { EmbedData, MarginPosition } from './types';

// Utility function to calculate aspect ratio
const calculateAspectRatio = (width?: number, height?: number): number => {
  if (!width || !height) return 0;
  return height / width;
};

// Transform embed data to CSS styles
const transformsStyle = (data: EmbedData): React.CSSProperties => {
  const style: React.CSSProperties = {};
  const aspectRatio = calculateAspectRatio(data.oembed?.width, data.oembed?.height);

  // Handle width
  if (!data.width || data.width?.type === 'percent') {
    const width = data?.width?.value ?? DEFAULT_EMBED_WIDTH;
    style.width = `calc(${width}% + 0px)`;

    if (aspectRatio > 0) {
      style.height = '0px';
      style.paddingBottom = `calc(${aspectRatio * width}% + 0px)`;
    }
  } else if (data?.width?.value) {
    style.width = `${data.width.value}px`;
    style.height = aspectRatio ? `${data.width.value * aspectRatio}px` : '100%';
    style.paddingBottom = '0px';
  }

  // Handle height. When NO height is set and the oEmbed payload carries an
  // aspect ratio, keep the ratio box the width branch just built — this branch
  // used to run unconditionally and clobber it (height back to a percentage of
  // a content-sized parent = 0px, a provider video silently rendering blank
  // for percent/omitted widths; acceptance-review find).
  if (!data.height) {
    if (aspectRatio === 0) {
      style.height = `calc(${DEFAULT_EMBED_HEIGHT}% + 0px)`;
      style.paddingBottom = '0px';
    }
  } else if (data.height.type === 'percent') {
    const height = data.height.value ?? DEFAULT_EMBED_HEIGHT;
    style.height = `calc(${height}% + 0px)`;
    style.paddingBottom = '0px';
  } else if (data.height.value) {
    style.height = `${data.height.value}px`;
    style.paddingBottom = '0px';
  }

  // Handle margins
  if (data.margin) {
    for (const [key, marginName] of Object.entries(MARGIN_KEY_MAPPING)) {
      const marginKey = key as MarginPosition;
      const marginValue = data.margin?.[marginKey];

      if (marginValue !== undefined) {
        if (data.margin.enabled) {
          (style as Record<string, unknown>)[marginName] = `${marginValue}px`;
        } else {
          (style as Record<string, unknown>)[marginName] = undefined;
        }
      }
    }
  }

  return style;
};

export interface EmbedProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Embed data containing URL, dimensions, and oembed info */
  data: EmbedData;
  /** Whether the embed is in read-only mode (enables pointer events) */
  isReadOnly?: boolean;
}

/**
 * Embed component for SDK widget
 * Displays embedded content from external providers (YouTube, Vimeo, etc.)
 */
export const Embed = forwardRef<HTMLDivElement, EmbedProps>(
  ({ data, isReadOnly = false, ...props }, ref) => {
    const containerStyle = useMemo(
      () => ({
        position: 'relative' as const,
        ...transformsStyle(data),
      }),
      [data],
    );

    const innerStyle = useMemo(
      () => ({
        position: 'absolute' as const,
        top: '0px',
        left: '0px',
        display: 'block' as const,
        width: '100%',
        height: '100%',
      }),
      [],
    );

    const iframeStyle = useMemo<React.CSSProperties>(
      () =>
        isReadOnly
          ? { display: 'block', border: 0 }
          : { display: 'block', border: 0, pointerEvents: 'none' },
      [isReadOnly],
    );

    const safeOembedIframe = useMemo(
      () => (data.oembed?.html ? parseSafeEmbedIframe(data.oembed.html) : null),
      [data.oembed?.html],
    );

    const safeParsedUrl = useMemo(() => normalizeSafeEmbedUrl(data.parsedUrl), [data.parsedUrl]);

    // Render sanitized oEmbed iframe directly as a React element (never dangerouslySetInnerHTML)
    if (safeOembedIframe && safeParsedUrl) {
      return (
        <div ref={ref} style={containerStyle} {...props}>
          <div style={innerStyle}>
            <iframe
              src={safeOembedIframe.src}
              width="100%"
              height="100%"
              frameBorder="0"
              allow={safeOembedIframe.allow}
              allowFullScreen={safeOembedIframe.allowFullScreen}
              referrerPolicy={safeOembedIframe.referrerPolicy}
              tabIndex={-1}
              style={iframeStyle}
              title={safeOembedIframe.title || 'embed'}
            />
          </div>
        </div>
      );
    }

    // Render iframe for validated parsed URL
    if (safeParsedUrl) {
      const hasAspectRatioBox =
        !data.height && calculateAspectRatio(data.oembed?.width, data.oembed?.height) > 0;
      const iframe = (
        <iframe
          src={safeParsedUrl}
          width="100%"
          height="100%"
          frameBorder="0"
          allow={DEFAULT_EMBED_ALLOW}
          allowFullScreen={true}
          tabIndex={-1}
          style={iframeStyle}
          title="embed"
        />
      );

      return (
        <div ref={ref} style={containerStyle} {...props}>
          {hasAspectRatioBox ? <div style={innerStyle}>{iframe}</div> : iframe}
        </div>
      );
    }

    // Render placeholder when no safe URL is present
    return (
      <div
        ref={ref}
        className="flex items-center justify-center cursor-pointer w-full h-full"
        {...props}
      >
        <VideoIcon
          className="fill-slate-300"
          width={DEFAULT_EMBED_SIZE}
          height={DEFAULT_EMBED_SIZE}
        />
      </div>
    );
  },
);

Embed.displayName = 'Embed';

// Backward compatibility alias
export const EmbedContent = Embed;
export type EmbedContentProps = EmbedProps;
