// Embed component for SDK widget

import { extractSafeEmbedIframe, toSafeEmbedUrl } from '@usertour/helpers';
import { VideoIcon } from '@usertour/icons';
import { forwardRef, useMemo } from 'react';

import {
  DEFAULT_EMBED_HEIGHT,
  DEFAULT_EMBED_SIZE,
  DEFAULT_EMBED_WIDTH,
  MARGIN_KEY_MAPPING,
} from './constants';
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

    // oembed.html is client-supplied step data, never trusted markup: reduce it
    // to its first http(s) iframe and render that as an element, so no script,
    // event handler or srcdoc in the stored payload can ever reach the DOM.
    const oembedIframe = useMemo(() => {
      if (!data.oembed?.html || typeof DOMParser === 'undefined') {
        return null;
      }
      return extractSafeEmbedIframe(data.oembed.html, new DOMParser());
    }, [data.oembed?.html]);

    // The fallback iframe loads parsedUrl directly; only http(s) may, since a
    // javascript: src runs in the embedding page's origin.
    const fallbackSrc = useMemo(() => toSafeEmbedUrl(data.parsedUrl), [data.parsedUrl]);

    // Render the provider's iframe from the oembed payload
    if (oembedIframe && fallbackSrc) {
      return (
        <div ref={ref} style={containerStyle} {...props}>
          <div style={innerStyle} className={isReadOnly ? '' : '[&>iframe]:pointer-events-none'}>
            <iframe
              src={oembedIframe.src}
              width="100%"
              height="100%"
              allow={oembedIframe.allow}
              allowFullScreen={oembedIframe.allowFullScreen}
              frameBorder={oembedIframe.frameBorder ?? '0'}
              referrerPolicy={oembedIframe.referrerPolicy as React.HTMLAttributeReferrerPolicy}
              tabIndex={-1}
              title={oembedIframe.title ?? 'embed'}
            />
          </div>
        </div>
      );
    }

    // Render iframe for parsed URL
    if (fallbackSrc) {
      const hasAspectRatioBox =
        !data.height && calculateAspectRatio(data.oembed?.width, data.oembed?.height) > 0;
      const iframeStyle: React.CSSProperties | undefined = isReadOnly
        ? undefined
        : {
            display: 'block',
            pointerEvents: 'none',
          };
      const iframe = (
        <iframe
          src={fallbackSrc}
          width="100%"
          height="100%"
          frameBorder="0"
          allow="accelerometer; autoplay; fullscreen; encrypted-media; gyroscope; picture-in-picture"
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

    // Render placeholder when no URL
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
