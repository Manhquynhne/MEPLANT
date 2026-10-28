import { useState } from "react";
import Cropper from "react-easy-crop";

/**
 * Chọn vùng cây trên ảnh gốc (khung vuông 1:1).
 * onChange nhận {x, y, width, height} theo pixel của ẢNH GỐC — backend sẽ crop và resize về 224×224.
 */
export default function ImageCropper({ src, initialArea, onChange }) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  return (
    <div className="cropper">
      <div className="cropper-area">
        <Cropper
          image={src}
          crop={crop}
          zoom={zoom}
          aspect={1}
          minZoom={1}
          maxZoom={5}
          showGrid
          initialCroppedAreaPixels={initialArea}
          onCropChange={setCrop}
          onZoomChange={setZoom}
          onCropComplete={(_, px) => onChange(px)}
        />
      </div>
      <label className="zoom">
        <span>Phóng to</span>
        <input type="range" min={1} max={5} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
      </label>
      <p className="hint">Kéo và phóng to để cây (hoặc bộ phận cần nhận diện) nằm gọn trong khung vuông.</p>
    </div>
  );
}
