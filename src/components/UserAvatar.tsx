import React, { useEffect, useState } from 'react';
import { useResolvedMedia } from '../lib/media';
import { isSafeUrl } from '../lib/utils';

interface UserAvatarProps {
  name?: string;
  avatarUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  onClick?: () => void;
  title?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-14 h-14 text-lg',
  xl: 'w-20 h-20 text-2xl',
};

export const UserAvatar: React.FC<UserAvatarProps> = ({
  name = 'Member',
  avatarUrl,
  size = 'sm',
  className = '',
  onClick,
  title,
}) => {
  const { src, thumbnail, missing } = useResolvedMedia(avatarUrl);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl, src]);

  const initial = (name.trim() || 'M').slice(0, 1).toUpperCase();
  const candidate = src || thumbnail;
  const validSrc = candidate && !imgError && !missing && isSafeUrl(candidate) ? candidate : '';

  if (validSrc) {
    return (
      <img
        src={validSrc}
        alt={name}
        title={title}
        referrerPolicy="no-referrer"
        onClick={onClick}
        onError={() => setImgError(true)}
        className={`${SIZE_CLASSES[size]} rounded-full object-cover border border-[#E7E1D7] dark:border-[#2E343C] bg-[#F0F4F8] dark:bg-[#222B36] shrink-0 ${
          onClick ? 'cursor-pointer hover:ring-2 hover:ring-[#C59D5F] transition-all' : ''
        } ${className}`}
      />
    );
  }

  return (
    <div
      aria-label={name}
      title={title}
      onClick={onClick}
      className={`${SIZE_CLASSES[size]} rounded-full bg-[#1E3A5F] text-white font-semibold flex items-center justify-center shrink-0 select-none ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {initial}
    </div>
  );
};
