export const PWX_LOGO_SRC = '/assets/aistudio/leohenrick30-cd-10616759_640__2__1ff19f1b.png';

interface PwxLogoProps {
  className?: string;
  alt?: string;
}

/**
 * Displays the user-provided PWX Records transparent logo tightly cropped
 * to remove empty top/bottom canvas padding, with no background box.
 */
export default function PwxLogo({
  className = 'h-8',
  alt = 'PWX Records Music Distribution',
}: PwxLogoProps) {
  return (
    <span className={`pwx-logo-frame ${className}`}>
      <img
        src={PWX_LOGO_SRC}
        alt={alt}
        referrerPolicy="no-referrer"
        className="pwx-logo-img"
      />
    </span>
  );
}
