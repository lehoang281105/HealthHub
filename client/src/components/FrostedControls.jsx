import React, { Children, cloneElement } from 'react';
import { Button } from '@ui-sdk/react/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { GlassLayer, GlassSwap } from '@/components/liquid-glass/glass-layer';

/**
 * Exact frosted pure-white Liquid Glass optics matching GlassInput:
 * bright clean white surface, delicate hairline border, and soft ambient shadow
 * without the heavy grey inner bevel ring.
 */
export const FROSTED_WHITE_OPTICS = {
  outlineColor: '#000000',
  outlineAlpha: 0.12,
  outlineWidth: 0.85,
  inner: 0.25,
  reflection: 0.25,
  caustic: 0.25,
  rim: 0.75,
  mirror: 0.25,
  saturation: 2,
  shadow: 0.45,
  shadowSoftness: 1.15,
  shadowOffset: 0.55,
  shadowFlush: true,
};

const BUTTON_SIZES = {
  sm: 'h-8 gap-1.5 px-4 text-[13px] [&_svg]:size-3.5',
  md: 'h-10 gap-2 px-5 text-sm [&_svg]:size-4',
  lg: 'h-12 gap-2 px-6 text-[15px] [&_svg]:size-[18px]',
  xl: 'h-16 gap-2.5 px-8 text-lg [&_svg]:size-5',
};

const SELECT_SIZES = {
  sm: 'h-8 pl-3.5 pr-3 text-[13px]',
  md: 'h-10 pl-4 pr-3.5 text-sm',
  lg: 'h-12 pl-5 pr-4 text-[15px]',
};

const WHITE_FALLBACK =
  'border border-black/10 bg-white/95 text-slate-900 shadow-sm backdrop-blur-md';

/**
 * Pure bright-white Liquid Glass button matching GlassInput's exact white frosted optics,
 * keeping full WebGL2 hover swell, press bounce, and gel pull physics.
 */
export function WhiteGlassButton({
  children,
  size = 'md',
  icon,
  iconPosition = 'end',
  pull = true,
  asChild = false,
  tempo,
  className = '',
  type = 'button',
  ...rest
}) {
  const own = asChild
    ? `${Children.only(children).props.className ?? ''} ${className}`
    : className;
  const corners = /(^|\s)!?rounded-/.test(own) ? '' : 'rounded-full';
  const classes = `inline-flex shrink-0 cursor-pointer items-center justify-center ${corners} font-semibold whitespace-nowrap select-none outline-none focus-visible:ring-2 focus-visible:ring-[#3291FF] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:opacity-40 [&_svg]:shrink-0 ${BUTTON_SIZES[size] || BUTTON_SIZES.md} ${WHITE_FALLBACK}`;

  const content = (label) => (
    <>
      <GlassLayer
        material="clear"
        tint={0.95}
        blur={3.5}
        optics={FROSTED_WHITE_OPTICS}
        pull={pull}
      />
      {icon && iconPosition === 'start' && <GlassSwap>{icon}</GlassSwap>}
      <GlassSwap>{label}</GlassSwap>
      {icon && iconPosition === 'end' && <GlassSwap>{icon}</GlassSwap>}
    </>
  );

  if (asChild) {
    const child = Children.only(children);
    return cloneElement(
      child,
      {
        ...rest,
        'data-glass-host': '',
        'data-glass-tempo': tempo,
        className: `${classes} ${child.props.className ?? ''} ${className}`,
      },
      content(child.props.children)
    );
  }

  return (
    <Button
      data-glass-host=""
      data-glass-tempo={tempo}
      type={type}
      className={`${classes} ${className}`}
      {...rest}
    >
      {content(children)}
    </Button>
  );
}

/**
 * Pure bright-white Liquid Glass select matching GlassInput's exact frosted white optics,
 * backed by @ui-sdk/react/select for full keyboard, typeahead, focus, and ARIA support.
 */
export function WhiteGlassSelect({
  label,
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  disabled,
  name,
  size = 'lg',
  className = '',
}) {
  const controlled = value !== undefined ? { value } : {};
  const initial = defaultValue !== undefined ? { defaultValue } : {};

  return (
    <Select
      {...controlled}
      {...initial}
      onValueChange={(next) => onValueChange?.(next ?? null)}
      placeholder={placeholder}
      disabled={disabled}
      name={name}
    >
      <div className={`hh-field w-full ${className}`}>
        {label && <SelectLabel className="hh-label">{label}</SelectLabel>}
        <SelectTrigger
          data-glass-host=""
          className={`group/glass relative flex w-full cursor-pointer items-center justify-between gap-2 rounded-full font-medium outline-none select-none focus-visible:ring-2 focus-visible:ring-[#3291FF] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 ${SELECT_SIZES[size] || SELECT_SIZES.lg} ${WHITE_FALLBACK}`}
        >
          <GlassLayer
            material="clear"
            tint={0.95}
            blur={3.5}
            swell={false}
            optics={FROSTED_WHITE_OPTICS}
          />
          <span className="min-w-0 flex-1 truncate text-left">
            <SelectValue />
          </span>
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-4 shrink-0 opacity-60"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </SelectTrigger>
      </div>

      {/* !overflow-visible prevents browser [popover] default overflow:auto from clipping GlassCard shadow */}
      <SelectContent
        sideOffset={8}
        className="z-50 min-w-[var(--anchor-width,14rem)] origin-top !overflow-visible !border-0 !bg-transparent !p-0 !shadow-none transition-[opacity,transform] duration-150 ease-out outline-none data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0"
      >
        <GlassCard
          tint={0.96}
          blur={10}
          optics={FROSTED_WHITE_OPTICS}
          className="rounded-[22px] p-1.5 text-[14.5px] text-slate-900"
        >
          <SelectList className="max-h-72 overflow-x-hidden overflow-y-auto rounded-[16px] outline-none">
            {(options || []).map((o) => (
              <SelectItem
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className="relative flex h-10 cursor-pointer items-center justify-between gap-2 rounded-xl px-3.5 font-medium whitespace-nowrap text-slate-800 outline-none select-none transition-colors data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-teal-50/90 data-[highlighted]:text-teal-900 data-[selected]:font-semibold data-[selected]:text-teal-700"
              >
                <span className="truncate">{o.label}</span>
              </SelectItem>
            ))}
          </SelectList>
        </GlassCard>
      </SelectContent>
    </Select>
  );
}

