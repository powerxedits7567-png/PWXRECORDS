import type { ImgHTMLAttributes } from 'react';
import { useResolvedMediaUrl } from '../../lib/firestoreMedia';

interface ResolvedImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src: string | undefined | null;
}

export function ResolvedImage({ src, alt = '', ...rest }: ResolvedImageProps) {
  const resolved = useResolvedMediaUrl(src);
  if (!resolved) {
    return <div className={rest.className} aria-hidden="true" />;
  }
  return <img src={resolved} alt={alt} referrerPolicy="no-referrer" {...rest} />;
}

interface ResolvedAudioProps {
  src: string | undefined | null;
  className?: string;
}

export function ResolvedAudio({ src, className }: ResolvedAudioProps) {
  const resolved = useResolvedMediaUrl(src);
  if (!resolved) {
    return (
      <p className="text-[11px] text-[#8fc4a2]">Loading uploaded audio...</p>
    );
  }
  return <audio controls preload="metadata" src={resolved} className={className} />;
}
