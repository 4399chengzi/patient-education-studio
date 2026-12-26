import { Icon } from "@/icons";

interface LibraryEmptyStateProps {
  title: string;
  hint?: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: string;
}

/** 资源库空状态：内联插画 + 提示语 + 可选重置按钮。 */
export function LibraryEmptyState({ title, hint, actionLabel, onAction, icon = "folder" }: LibraryEmptyStateProps) {
  return (
    <div className="library-empty library-empty-rich">
      <div className="library-empty-card">
        <svg className="library-empty-art" viewBox="0 0 180 120" aria-hidden="true">
          <rect x="20" y="24" width="104" height="72" rx="12" fill="var(--library-empty-bg)" stroke="var(--library-empty-line)" />
          <rect x="34" y="38" width="46" height="34" rx="7" fill="var(--library-empty-accent)" opacity="0.55" />
          <path d="M39 66l12-12 9 9 7-7 9 11" fill="none" stroke="var(--library-empty-line-strong)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="88" y="38" width="24" height="6" rx="3" fill="var(--library-empty-line-strong)" />
          <rect x="88" y="50" width="18" height="6" rx="3" fill="var(--library-empty-line)" />
          <rect x="88" y="62" width="22" height="6" rx="3" fill="var(--library-empty-line)" />
          <circle cx="134" cy="70" r="24" fill="var(--library-empty-bg)" stroke="var(--library-empty-line-strong)" strokeWidth="3" />
          <path d="M151 87l16 16" stroke="var(--library-empty-line-strong)" strokeWidth="4" strokeLinecap="round" />
          <path d="M124 70h20" stroke="var(--library-empty-line-strong)" strokeWidth="3" strokeLinecap="round" />
        </svg>
        <span className="library-empty-icon" aria-hidden="true"><Icon name={icon} size={20} /></span>
        <h2>{title}</h2>
        {hint ? <p>{hint}</p> : null}
        {actionLabel && onAction ? (
          <button type="button" className="library-empty-reset" onClick={onAction}>
            <Icon name="refresh" size={15} />
            {actionLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
