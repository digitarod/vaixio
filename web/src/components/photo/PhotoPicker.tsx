import { useId } from "react";
import { fitsInstagram } from "../../lib/photo-file";
import { MAX_PHOTOS, type SelectedPhoto } from "./photo-post";

interface PhotoPickerProps {
  photos: SelectedPhoto[];
  /** Instagramに投稿する時だけ、縦横比を警告する */
  warnRatio: boolean;
  uploading: boolean;
  disabled: boolean;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
}

/** 写真の選択と、選んだ写真の一覧。 */
export function PhotoPicker({ photos, warnRatio, uploading, disabled, onAdd, onRemove }: PhotoPickerProps) {
  const id = useId();
  const locked = disabled || uploading || photos.length >= MAX_PHOTOS;
  const outside = warnRatio ? photos.flatMap((photo, i) => (fitsInstagram(photo) ? [] : [i + 1])) : [];

  return (
    <div className="flex flex-col gap-3">
      <label htmlFor={id} className="text-[13px] font-medium text-[#5c5663]">写真（{MAX_PHOTOS}枚まで、選んだ順に投稿）</label>
      <input
        id={id}
        type="file"
        accept="image/jpeg,image/png"
        multiple
        disabled={locked}
        className="text-sm text-[#5c5663] file:mr-3 file:rounded-xl file:border file:border-[#dedbe4] file:bg-white file:px-4 file:py-2.5 file:text-sm file:font-medium file:text-[#5d5765] disabled:opacity-60"
        onChange={(e) => {
          onAdd([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      {uploading && <p role="status" className="text-xs text-[#7c7683]">写真を読み込んでいます...</p>}
      {photos.length > 0 && (
        <ul aria-label="選んだ写真" className="grid grid-cols-3 gap-3 sm:grid-cols-5">
          {photos.map((photo, i) => (
            <li key={photo.id} className="flex flex-col gap-1">
              <img src={photo.previewUrl} alt={`${i + 1}枚目`} className="aspect-square w-full rounded-xl border border-[#e6e3eb] bg-[#f4f2f7] object-contain" />
              <button
                type="button"
                disabled={disabled}
                aria-label={`${i + 1}枚目を外す`}
                className="py-1 text-xs text-[#7c7683] underline disabled:opacity-60"
                onClick={() => onRemove(photo.id)}
              >
                外す
              </button>
            </li>
          ))}
        </ul>
      )}
      {outside.length > 0 && (
        <p className="text-xs text-amber-800">
          {outside.join("・")}枚目は縦長か横長すぎるため、Instagramで投稿に失敗することがあります。縦横比4:5〜1.91:1の写真がおすすめです。
        </p>
      )}
    </div>
  );
}
