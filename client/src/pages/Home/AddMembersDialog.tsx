import { useEffect, useId, useRef, useState } from "react";
import { searchDirectory } from "@/lib/directory";
import type { DirectoryUser } from "@/lib/directory";
import type { AccountRole, AddMembersResult } from "@/types/workshop";
import { Modal } from "./Modal";

interface AddMembersDialogProps {
  onClose: () => void;
  onSubmit: (userIds: string[], role: AccountRole) => Promise<AddMembersResult>;
}

const ROLE_OPTIONS: Array<[AccountRole, string]> = [
  ["user", "用户（可生图、生视频）"],
  ["reviewer", "审核（用户权限 + 审片）"],
];

const isAssignableRole = (value: string): value is AccountRole =>
  value === "user" || value === "reviewer";

const detailOf = (user: DirectoryUser): string =>
  [user.department, user.employeeNo ? `工号 ${user.employeeNo}` : "", user.email]
    .filter(Boolean)
    .join(" · ") || "通讯录成员";

export function AddMembersDialog({ onClose, onSubmit }: AddMembersDialogProps) {
  const inputId = useId();
  const [keyword, setKeyword] = useState("");
  const [options, setOptions] = useState<DirectoryUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [selected, setSelected] = useState<DirectoryUser[]>([]);
  const [role, setRole] = useState<AccountRole>("user");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retryToken, setRetryToken] = useState(0);
  const requestRef = useRef(0);
  const lockRef = useRef(false);

  useEffect(() => {
    const query = keyword.trim();
    requestRef.current += 1;
    const requestId = requestRef.current;
    if (!query) {
      setOptions([]);
      setSearching(false);
      setSearchError("");
      return;
    }
    setSearching(true);
    setSearchError("");
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const users = await searchDirectory(query);
          if (requestRef.current !== requestId) return;
          setOptions(users);
          setSearching(false);
        } catch {
          if (requestRef.current !== requestId) return;
          setOptions([]);
          setSearching(false);
          setSearchError("通讯录搜索失败，请稍后重试");
        }
      })();
    }, 300);
    return () => clearTimeout(timer);
  }, [keyword, retryToken]);

  const toggle = (user: DirectoryUser): void => {
    setSelected((prev) =>
      prev.some((item) => item.userId === user.userId)
        ? prev.filter((item) => item.userId !== user.userId)
        : [...prev, user],
    );
  };

  const changedFields = selected.length + (role !== "user" ? 1 : 0);
  const submit = async (): Promise<boolean> => {
    if (lockRef.current || !selected.length) return false;
    lockRef.current = true;
    setBusy(true);
    setError("");
    try {
      await onSubmit(selected.map((item) => item.userId), role);
      return true;
    } catch (submitError) {
      setError(
        submitError instanceof Error && submitError.message
          ? submitError.message
          : "加入成员失败，请稍后重试",
      );
      lockRef.current = false;
      setBusy(false);
      return false;
    }
  };

  const firstOption = options[0];
  const trimmed = keyword.trim();

  return (
    <Modal
      title="从组织架构添加成员"
      subtitle="输入姓名或工号搜索通讯录成员，点选加入；新成员按所选权限授权，已在系统中的账号会自动跳过。"
      onClose={onClose}
      busy={busy}
      dirty={changedFields > 0}
      changedFields={changedFields}
      dirtyLabel="添加成员"
      onDiscard={() => { setSelected([]); setRole("user"); }}
      onSaveAndLeave={async () => {
        const saved = await submit();
        if (!saved) return false;
      }}
      className="add-members-dialog"
    >
      {(modal) => (
        <>
        <div className="member-search-field">
          <label htmlFor={inputId}>选择成员</label>
          <input
            id={inputId}
            className="member-search-input"
            type="search"
            value={keyword}
            placeholder="输入姓名或工号，例如 张三 / 10086"
            autoFocus
            disabled={busy}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && firstOption) {
                event.preventDefault();
                toggle(firstOption);
              }
            }}
          />
        </div>
        {searching ? <p className="member-search-hint">正在搜索通讯录…</p> : null}
        {searchError ? (
          <p className="member-search-hint">
            {searchError}
            <button
              type="button"
              className="member-search-retry"
              onClick={() => setRetryToken((token) => token + 1)}
            >
              重试
            </button>
          </p>
        ) : null}
        {!searching && !searchError && trimmed && !options.length ? (
          <p className="member-search-hint">没有找到匹配的成员，换个姓名或工号试试。</p>
        ) : null}
        {options.length ? (
          <div className="member-search-results" role="listbox" aria-label="通讯录搜索结果">
            {options.map((user) => {
              const added = selected.some((item) => item.userId === user.userId);
              return (
                <button
                  key={user.userId}
                  type="button"
                  role="option"
                  aria-selected={added}
                  className="member-search-option"
                  disabled={busy}
                  onClick={() => toggle(user)}
                >
                  <span>
                    <strong>{user.name}</strong>
                    <small>{detailOf(user)}</small>
                  </span>
                  <em>{added ? "已添加" : "添加"}</em>
                </button>
              );
            })}
          </div>
        ) : null}
        {selected.length ? (
          <div className="member-chip-list" aria-label="已选成员">
            {selected.map((user) => (
              <span key={user.userId} className="member-chip">
                {user.name}
                {user.employeeNo ? `（${user.employeeNo}）` : ""}
                <button
                  type="button"
                  aria-label={`移除 ${user.name}`}
                  disabled={busy}
                  onClick={() => toggle(user)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <div className="rw-assign-field">
          <label>
            初始角色
            <select
              value={role}
              disabled={busy}
              onChange={(event) => {
                if (isAssignableRole(event.target.value)) setRole(event.target.value);
              }}
            >
              {ROLE_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="confirm-body">
          加入后可在账号列表继续调整角色或停用；访问者是未授权的默认状态，无需分配，只能聊天。
        </p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="confirm-actions">
          <button type="button" className="confirm-btn" onClick={() => modal.requestClose()} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            className="confirm-btn primary"
            onClick={() => { void submit(); }}
            disabled={busy || !selected.length}
            aria-busy={busy}
          >
            {busy
              ? "加入中…"
              : selected.length
                ? `加入 ${selected.length} 名成员`
                : "加入成员"}
          </button>
        </div>
        </>
      )}
    </Modal>
  );
}
