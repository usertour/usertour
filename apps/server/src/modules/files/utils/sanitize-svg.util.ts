import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';

type SvgPurifier = {
  purify: ReturnType<typeof createDOMPurify>;
  serialize: (node: Node) => string;
};

let purifier: SvgPurifier | undefined;

// One DOM window for the whole process: creating one costs far more than a sanitize.
const getPurifier = (): SvgPurifier => {
  if (!purifier) {
    const { window } = new JSDOM('');
    const serializer = new window.XMLSerializer();
    purifier = {
      purify: createDOMPurify(window),
      serialize: (node) => serializer.serializeToString(node),
    };
  }
  return purifier;
};

/**
 * Removes everything from an SVG that could run script or act as a page
 * (scripts, event handlers, javascript: links, foreignObject, ...), keeping
 * the SVG and SVG-filter vocabularies. Returns the `<svg>` root as standalone
 * XML, or null when there is none.
 *
 * Parsed as HTML, the parser DOMPurify is built and tested for; its XHTML
 * mode drops mixed-case SVG names such as viewBox and linearGradient. The
 * result is serialized as XML rather than taken as an HTML string: HTML
 * output writes entities such as `&nbsp;` that a standalone SVG file can't
 * contain, and leaves out the xmlns an SVG file needs to render.
 */
export const sanitizeSvg = (svg: Buffer): Buffer | null => {
  const { purify, serialize } = getPurifier();
  // RETURN_DOM yields the <body> the markup was parsed into.
  const body = purify.sanitize(svg.toString('utf8'), {
    USE_PROFILES: { svg: true, svgFilters: true },
    RETURN_DOM: true,
  }) as HTMLElement;
  const root = Array.from(body.children).find((element) => element.localName === 'svg');
  return root ? Buffer.from(serialize(root), 'utf8') : null;
};
