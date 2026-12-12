import { cuid, defaultColumn, defaultStep } from '@usertour/helpers';
import { StepContentType } from '@usertour/types';

import { ValidationError } from '@/modules/common/errors/errors';

import {
  RepresentationAction,
  RepresentationBlock,
  RepresentationPlacement,
  RepresentationQuestion,
  RepresentationTarget,
  RepresentationTrigger,
} from './representation.schema';
import { compileText } from './text.compile';
import {
  CompileResolvers,
  DismissVariant,
  collectEchoableActions,
  compileActions,
  compileConditions,
  compileTriggers,
} from './rules.compile';
import { compileTargetToElementData } from './target.compile';
import { decompileText } from './text.decompile';

/**
 * Compile a representation step back into the internal step shape the domain
 * `updateContentVersion` accepts — the inverse of the decompiler. Writes are a
 * FIELD-LEVEL MERGE onto the existing internal step (matched by step cvid /
 * block id): representation-expressible fields are overwritten, while styling, the
 * "auto" target fingerprint, and setting offsets are preserved from `existing`.
 */
export interface CompiledStep {
  cvid: string;
  themeId: string | null;
  name: string;
  type: string;
  sequence: number;
  data: unknown;
  target: unknown;
  trigger: unknown;
  setting: unknown;
}

type InternalStep = {
  cvid?: string;
  themeId?: string | null;
  data?: unknown;
  target?: unknown;
  setting?: unknown;
  trigger?: unknown;
};

/** The fields the compiler reads — satisfied by both the read step and write input. */
type StepToCompile = {
  cvid?: string | null;
  themeId?: string | null;
  name: string;
  type: string;
  sequence: number;
  target?: RepresentationTarget;
  placement?: RepresentationPlacement;
  width?: number;
  skippable?: boolean;
  explicitCompletionStep?: boolean;
  /** Omitted = keep the matched existing step's content ([] explicitly clears). */
  content?: RepresentationBlock[];
  triggers?: RepresentationTrigger[];
  onClick?: RepresentationAction[];
};

/**
 * `dismiss` compiles to the HOST type's variant (flow steps → `flow-dismis`,
 * embed steps → `embed-dismis`): each renderer registers only its own
 * handler, so the wrong variant silently no-ops. Threaded into the content
 * blocks, the triggers and the click-to-advance actions alike.
 */
export function compileStep(
  step: StepToCompile,
  existing: InternalStep | undefined,
  r: CompileResolvers,
  dismiss: DismissVariant = 'flow-dismis',
): CompiledStep {
  // Non-representable actions on the existing step (builder-authored
  // javascript-evaluate etc.) — echoing their read-back form preserves them.
  const resolvers: CompileResolvers = existing
    ? {
        ...r,
        echoActions: collectEchoableActions(existing.data, existing.trigger, existing.target),
      }
    : r;
  const target: Record<string, unknown> = step.target
    ? (compileTargetToElementData(step.target, existing?.target) as Record<string, unknown>)
    : ((existing?.target as Record<string, unknown>) ?? {});
  // "Click the target element to advance" actions live on target.actions (the SDK
  // reads currentStep.target.actions). An explicit onClick sets them; when omitted
  // the target field-merge above already preserved any existing ones.
  if (step.onClick !== undefined) {
    target.actions = compileActions(step.onClick, resolvers, dismiss);
  }
  return {
    // cvid is server-owned: preserve the matched existing step's cvid on update,
    // generate a fresh one on create. Never taken from client input.
    cvid: step.cvid ?? existing?.cvid ?? cuid(),
    // Per-step theme override: omit (undefined) preserves the existing value,
    // explicit null clears it (inherit the version theme), a string sets it.
    themeId: step.themeId !== undefined ? step.themeId : (existing?.themeId ?? null),
    name: step.name,
    type: step.type,
    sequence: step.sequence,
    // Omit (undefined) preserves the existing step's content, exactly like
    // `triggers` below — an acceptance review caught a placement-only echo
    // wiping every block because the schema default turned "omitted" into []
    // before the merge could see the difference. Explicit [] still clears.
    data:
      step.content !== undefined
        ? compileContent(step.content, existing?.data, resolvers, dismiss)
        : (existing?.data ?? []),
    target,
    // Omit (undefined) preserves the existing step's triggers, like themeId /
    // onClick above — otherwise a partial update that doesn't re-send `triggers`
    // would silently wipe auto-advance / conditional-dismiss / navigate rules
    // (compileTriggers(undefined) → []).
    trigger:
      step.triggers !== undefined
        ? compileTriggers(step.triggers, resolvers, dismiss)
        : ((existing?.trigger as ReturnType<typeof compileTriggers>) ?? []),
    setting: compileSetting(step, existing?.setting),
  };
}

// ── Setting (merge placement / width / skippable into existing) ───────────────

// The builder seeds every new step with a full default setting (position:'center',
// side/align, alignType:'auto', skippable, offsets, …) and the SDK relies on them
// — e.g. a modal with no `position` is anchored off-screen (tour.tsx reads
// `setting.position ?? ''`), and a missing `skippable`/`alignType` drops the close
// button / collision-avoidance. Mirror how non-flow `data` is seeded at create:
// seed these defaults (SSOT: `@usertour/helpers`) ONLY on create (no existing), so
// an API step renders like a builder one while update keeps a faithful round-trip.
const DEFAULT_STEP_SETTING = defaultStep.setting as Record<string, unknown>;

function compileSetting(step: StepToCompile, existingSetting: unknown): unknown {
  const s: Record<string, unknown> = {
    ...(existingSetting != null
      ? (existingSetting as Record<string, unknown>)
      : DEFAULT_STEP_SETTING),
  };
  const p = step.placement;
  if (p && 'position' in p) {
    s.position = p.position;
    if (p.offsetX !== undefined) s.positionOffsetX = p.offsetX;
    if (p.offsetY !== undefined) s.positionOffsetY = p.offsetY;
    if (p.backdrop !== undefined) s.enabledBackdrop = p.backdrop;
    // No blockTarget on this branch: it is tooltip-only at render time, so the
    // grid placement no longer accepts it (see representationPlacement).
  } else if (p) {
    // Tooltip placement (the non-modal member; side/align/alignType all
    // optional). alignType is DERIVED so the author's direction is honored
    // without them knowing the internal auto/fixed flag: an explicit alignType
    // wins; otherwise giving side or align means "pin here" → `fixed`; giving
    // neither leaves the seeded `auto` (auto-position + flip to avoid the edge).
    const tp = p as Exclude<RepresentationPlacement, { position: unknown }>;
    if (tp.side !== undefined) s.side = tp.side;
    if (tp.align !== undefined) s.align = tp.align;
    if (tp.sideOffset !== undefined) s.sideOffset = tp.sideOffset;
    if (tp.alignOffset !== undefined) s.alignOffset = tp.alignOffset;
    if (tp.alignType !== undefined) {
      s.alignType = tp.alignType;
    } else if (tp.side !== undefined || tp.align !== undefined) {
      s.alignType = 'fixed';
    }
    if (tp.backdrop !== undefined) s.enabledBackdrop = tp.backdrop;
    if (tp.blockTarget !== undefined) s.enabledBlockTarget = tp.blockTarget;
  }
  if (step.width !== undefined) s.width = step.width;
  if (step.skippable !== undefined) s.skippable = step.skippable;
  if (step.explicitCompletionStep !== undefined) {
    s.explicitCompletionStep = step.explicitCompletionStep;
  }
  // Guarantee a modal renders on-screen even when updating a legacy step whose
  // existing setting lacks a position (create already gets it from the defaults).
  if (step.type === StepContentType.MODAL && s.position === undefined) {
    s.position = (DEFAULT_STEP_SETTING.position as string) ?? 'center';
  }
  return s;
}

// ── Content (blocks → ContentEditorRoot[], merged by block id) ────────────────

function indexElements(data: unknown): Map<string, any> {
  const map = new Map<string, any>();
  for (const root of Array.isArray(data) ? data : []) {
    for (const col of (root?.children as any[]) ?? []) {
      for (const el of (col?.children as any[]) ?? []) {
        if (el?.id) {
          map.set(el.id, el);
        }
      }
    }
  }
  return map;
}

// Representation styling → internal element shapes. width: `unit` → `type`;
// spacing carries an `enabled` flag (default true when the author set any side);
// column justify/align are stored as the tailwind classes the renderer applies.
const toInternalWidth = (w: { unit: string; value?: number }) => ({
  type: w.unit,
  ...(w.value !== undefined ? { value: w.value } : {}),
});
const toInternalSpacing = (s: {
  enabled?: boolean;
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}) => ({
  enabled: s.enabled ?? true,
  ...(s.top !== undefined ? { top: s.top } : {}),
  ...(s.bottom !== undefined ? { bottom: s.bottom } : {}),
  ...(s.left !== undefined ? { left: s.left } : {}),
  ...(s.right !== undefined ? { right: s.right } : {}),
});

export function compileContent(
  blocks: RepresentationBlock[],
  existingData: unknown,
  r: CompileResolvers,
  dismiss: DismissVariant = 'flow-dismis',
): unknown {
  const byId = indexElements(existingData);
  return (blocks ?? []).map((block) => {
    if (block.type === 'columns') {
      return {
        id: block.id ?? cuid(),
        element: { type: 'group' },
        children: block.columns.map((col) => ({
          id: cuid(),
          element: {
            // Seed the shared column defaults (fill + centered) so API columns render
            // like builder ones; explicit per-column width/justify/align/padding override.
            ...defaultColumn,
            ...(col.width ? { width: toInternalWidth(col.width) } : {}),
            ...(col.justify ? { justifyContent: `justify-${col.justify}` } : {}),
            ...(col.align ? { alignItems: `items-${col.align}` } : {}),
            ...(col.padding ? { padding: toInternalSpacing(col.padding) } : {}),
          },
          children: col.blocks.map((b) => compileElement(b, byId, r, dismiss)),
        })),
      };
    }
    return {
      id: cuid(),
      element: { type: 'group' },
      children: [
        {
          id: cuid(),
          // Implicit single column wrapping a block — seed the shared column defaults
          // (defaultColumn: fill + centered) so an API step renders like a builder one,
          // mirroring how steps seed DEFAULT_STEP_SETTING.
          element: { ...defaultColumn },
          children: [compileElement(block, byId, r, dismiss)],
        },
      ],
    };
  });
}

function compileElement(
  block: RepresentationBlock,
  byId: Map<string, any>,
  r: CompileResolvers,
  dismiss: DismissVariant = 'flow-dismis',
): any {
  const existing = block.id ? byId.get(block.id) : undefined;
  const id = block.id ?? cuid();
  const keepStyle = existing?.element ?? {};

  switch (block.type) {
    case 'text': {
      // Field-merge: markdown can't carry align / color / underline, but those
      // live on the existing Slate. If the author didn't actually change the text
      // (its markdown still decompiles to the same string), keep the original
      // Slate so those marks survive a write-back; only regenerate when the
      // markdown was rewritten. (Mirrors the keepStyle merge image/button get.)
      const prevText = existing?.element;
      const unchanged =
        prevText?.type === 'text' &&
        Array.isArray(prevText.data) &&
        decompileText(prevText.data) === block.markdown;
      return {
        id,
        element: {
          type: 'text',
          data: unchanged ? prevText.data : compileText(block.markdown),
        },
        children: null,
      };
    }
    case 'image': {
      const { fileId: previousId, ...style } = keepStyle;
      const fileId = block.fileId ?? (keepStyle.url === block.url ? previousId : undefined);
      return {
        id,
        element: {
          ...style,
          type: 'image',
          url: block.url,
          ...(fileId ? { fileId } : {}),
          ...(block.alt ? { alt: block.alt } : {}),
          ...(block.link
            ? { link: { url: block.link.url, openType: block.link.newTab ? 'new' : 'same' } }
            : {}),
          ...(block.width ? { width: toInternalWidth(block.width) } : {}),
          ...(block.margin ? { margin: toInternalSpacing(block.margin) } : {}),
        },
        children: null,
      };
    }
    case 'button':
      return {
        id,
        element: {
          ...keepStyle,
          type: 'button',
          ...(block.margin ? { margin: toInternalSpacing(block.margin) } : {}),
          data: {
            ...((keepStyle as any).data ?? {}),
            // The button's cvid is its stable analytics identity (button_clicked
            // keys on it) — same precedence as a question's: an echoed cvid, then
            // the cvid of the element matched by block id, then a fresh one.
            cvid: block.cvid ?? (keepStyle as any).data?.cvid ?? cuid(),
            text: block.text,
            ...(block.variant ? { type: block.variant } : {}),
            actions: compileActions(block.actions, r, dismiss),
            ...(block.disabledWhen
              ? {
                  disableButton: true,
                  disableButtonConditions: compileConditions(block.disabledWhen, r),
                }
              : {}),
            ...(block.hiddenWhen
              ? { hideButton: true, hideButtonConditions: compileConditions(block.hiddenWhen, r) }
              : {}),
          },
        },
        children: null,
      };
    case 'embed':
      return {
        id,
        element: {
          ...keepStyle,
          type: 'embed',
          url: block.url,
          ...(block.width ? { width: toInternalWidth(block.width) } : {}),
          ...(block.height ? { height: toInternalWidth(block.height) } : {}),
          ...(block.margin ? { margin: toInternalSpacing(block.margin) } : {}),
        },
        children: null,
      };
    case 'question': {
      // The question's cvid is its stable analytics identity (responses key on it).
      // Honor an echoed cvid first (same as step cvid), then the cvid of the element
      // matched by block id, then generate — so a maintainer who reads a version and
      // writes it back keeps the question's analytics identity even if block ids churn.
      const existingCvid = (existing?.element as any)?.data?.cvid;
      const q = compileQuestion(block.question, existingCvid);
      return {
        id,
        element: {
          type: q.type,
          data: {
            ...((keepStyle as any).data ?? {}),
            ...q.data,
            ...(block.actions ? { actions: compileActions(block.actions, r, dismiss) } : {}),
          },
        },
        children: null,
      };
    }
    default:
      // 'unsupported' — echo-only, mirroring the resource-center block codec:
      // echoed back with its id it preserves the original element verbatim;
      // AUTHORING a fresh one is meaningless, and the old empty-text fallback
      // silently shipped renderable-but-blank content (a real acceptance-eval
      // finding) — reject instead.
      if (!existing) {
        throw new ValidationError(
          'An `unsupported` block is echo-only — it preserves an existing block this API ' +
            'cannot edit. Remove it, or echo it back exactly as read (including its `id`).',
        );
      }
      return existing;
  }
}

function compileQuestion(
  q: RepresentationQuestion,
  existingCvid?: string,
): { type: string; data: any } {
  const bind = q.bindAttribute ? { bindToAttribute: true, selectedAttribute: q.bindAttribute } : {};
  const base = { cvid: q.cvid ?? existingCvid ?? cuid(), name: q.name, ...bind };
  switch (q.kind) {
    case 'nps':
      return {
        type: 'nps',
        data: {
          ...base,
          ...(q.lowLabel ? { lowLabel: q.lowLabel } : {}),
          ...(q.highLabel ? { highLabel: q.highLabel } : {}),
        },
      };
    case 'rating':
      return {
        type: q.style === 'star' ? 'star-rating' : 'scale',
        data: {
          ...base,
          lowRange: q.range.low,
          highRange: q.range.high,
          ...(q.lowLabel ? { lowLabel: q.lowLabel } : {}),
          ...(q.highLabel ? { highLabel: q.highLabel } : {}),
        },
      };
    case 'text':
      return {
        type: q.multiline ? 'multi-line-text' : 'single-line-text',
        data: {
          ...base,
          ...(q.placeholder ? { placeholder: q.placeholder } : {}),
          ...(q.buttonText ? { buttonText: q.buttonText } : {}),
          ...(q.required !== undefined ? { required: q.required } : {}),
        },
      };
    case 'choice':
      return {
        type: 'multiple-choice',
        data: {
          ...base,
          options: q.options.map((o) => ({ label: o.label, value: o.value, checked: false })),
          allowMultiple: q.allowMultiple,
          ...(q.enableOther !== undefined ? { enableOther: q.enableOther } : {}),
          ...(q.otherPlaceholder ? { otherPlaceholder: q.otherPlaceholder } : {}),
          ...(q.shuffle !== undefined ? { shuffleOptions: q.shuffle } : {}),
          ...(q.buttonText ? { buttonText: q.buttonText } : {}),
        },
      };
  }
}
