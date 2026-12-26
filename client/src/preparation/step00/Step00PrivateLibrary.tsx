import { Icon } from "@/icons";

export function Step00PrivateLibrary() {
  return (
    <section id="s0-library" className="s0-module s0-module-placeholder" aria-label="私域资料库">
      <div className="s0-library-placeholder">
        <span className="s0-library-icon" aria-hidden="true">
          <Icon name="folder" size={22} />
        </span>
        <div>
          <strong>资料库建设中</strong>
          <p>目前无需在这里选择资料，也不影响生成患教内容。你可以在上方添加已发表科普资料，或直接填写核心信息点。</p>
        </div>
      </div>
    </section>
  );
}
