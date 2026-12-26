import { useEffect, useState } from "react";
import { Icon } from "@/icons";
import { Image } from "@client/src/components/ui/image";
import type { LibraryItem } from "@/types/workshop";
import { ASSET_TYPE_LABELS, assetCoverSrc, itemSubtype } from "./helpers";

interface AssetCoverProps {
  item: LibraryItem;
}

/** 资源卡片统一 16:9 封面：加载失败或无封面时展示规范占位图，避免裂图与空白灰块。 */
export function AssetCover({ item }: AssetCoverProps) {
  const [failed, setFailed] = useState(false);
  const src = assetCoverSrc(item);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <Image
        src={src}
        alt={`${item.title}封面`}
        loading="lazy"
        onError={() => setFailed(true)}
        style={{ backgroundImage: "none" }}
      />
    );
  }

  if (item.type === "reference") {
    return (
      <div className="library-cover-placeholder is-reference" data-cover-fallback="true" role="img" aria-label="参考资料占位图">
        <Icon name="file" size={32} />
        <strong>{itemSubtype(item)}</strong>
        <small>参考资料</small>
      </div>
    );
  }

  return (
    <div
      className={`library-cover-placeholder is-${item.type}`}
      data-cover-fallback="true"
      role="img"
      aria-label={`${ASSET_TYPE_LABELS[item.type]}占位图`}
    >
      <Icon name={item.type === "video" ? "film" : "image"} size={32} />
      <strong>{item.type === "video" ? "视频封面暂不可用" : "图片封面暂不可用"}</strong>
      <small>{failed ? "可打开预览查看原文件" : ASSET_TYPE_LABELS[item.type]}</small>
    </div>
  );
}
