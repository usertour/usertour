import { Avatar as DiceBearAvatar, Style } from '@dicebear/core/lite';
import shapes from '@dicebear/styles/shapes.json';
import { cn } from '@usertour/tailwind';
import { useMemo, useState } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '../primitives/avatar';
import { avatarSeedHash, avatarSizeClasses } from './avatar-utils';

const shapesStyle = new Style(shapes);

// Keep each background paired with three contrasting shapes at small sizes.
const palettes = [
  ['ebdcff', '9783ff', '482db3', 'ffab78'],
  ['c8f4e4', '63d3bb', '0c5c62', 'ffc976'],
  ['ffe1d5', 'fa7e87', '81324d', 'ffb361'],
  ['bed8ff', '6391fa', '294685', '75e9eb'],
  ['ffd5ef', 'df7fd0', '712c74', 'ff9a82'],
  ['d7f689', '70cda5', '214e4a', 'f9d476'],
  ['b1c9ff', '837af0', '483c88', 'fd9eac'],
];

const getAvatarSrc = (seed: string) => {
  const [backgroundColor, shape1Color, shape2Color, shape3Color] =
    palettes[avatarSeedHash(seed) % palettes.length];
  return new DiceBearAvatar(shapesStyle, {
    seed,
    backgroundColor,
    shape1Color,
    shape2Color,
    shape3Color,
  }).toDataUri();
};

interface UserAvatarProps {
  /** The account ID, or the invitation ID for a pending member. */
  seed: string | null | undefined;
  name?: string | null;
  src?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const getInitials = (name?: string | null) => {
  if (!name) return 'U';
  return name
    .split(' ')
    .map((word) => word.charAt(0))
    .join('')
    .toUpperCase()
    .slice(0, 2);
};

// Radix mounts this while the photo loads and whenever it is absent or unavailable.
const UserAvatarPlaceholder = ({ seed, name }: Pick<UserAvatarProps, 'seed' | 'name'>) => {
  const [failedSeed, setFailedSeed] = useState<string>();
  const generated = useMemo(() => (seed ? getAvatarSrc(seed) : undefined), [seed]);
  if (!seed || !generated || seed === failedSeed) return getInitials(name);
  return (
    <img
      src={generated}
      alt={name || 'User avatar'}
      className="h-full w-full object-cover"
      onError={() => setFailedSeed(seed)}
    />
  );
};

export const UserAvatar = ({ seed, name, src, size = 'md', className }: UserAvatarProps) => {
  return (
    <Avatar className={cn(avatarSizeClasses[size], className)}>
      <AvatarImage src={src || undefined} alt={name || 'User avatar'} />
      <AvatarFallback className={cn('bg-primary/80', 'text-background')}>
        <UserAvatarPlaceholder seed={seed} name={name} />
      </AvatarFallback>
    </Avatar>
  );
};
