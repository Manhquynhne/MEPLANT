import os
import numpy as np
import pandas as pd
from sklearn.metrics import f1_score

BENCH = r"C:\KLTN\MEPLANT\bench"      # ← sửa thành đường dẫn thật của bạn
SEEDS = [42, 7, 123, 2024, 31]
N_CLS = 70

m = pd.read_csv(f"{BENCH}/manifest.csv", keep_default_na=False)
y = m["label"].to_numpy()
names = m.drop_duplicates("label").set_index("label")["species"].to_dict()

counts = m["label"].value_counts()
small = sorted(counts[counts < 200].index)
print(f"Số lớp dưới 200 ảnh: {len(small)}")
print([names[i] for i in small])

for bid in ["B5", "B4", "B1", "C3"]:
    f1s = []
    for seed in SEEDS:
        p = f"{BENCH}/results/preds_B/{bid}_s{seed}.npz"
        if not os.path.exists(p):
            continue
        d = dict(np.load(p))
        if "lr" not in d:
            continue
        f1s.append(f1_score(y[d["test_idx"]], d["lr"],
                            labels=range(N_CLS), average=None, zero_division=0))
    if not f1s:
        print(f"{bid}: không tìm thấy file dự đoán")
        continue
    f1 = np.mean(f1s, axis=0)
    mask = np.zeros(N_CLS, bool); mask[small] = True
    print(f"{bid}: lớp nhỏ {f1[mask].mean()*100:.1f}%  |  "
          f"lớp còn lại {f1[~mask].mean()*100:.1f}%  |  "
          f"chênh {(f1[~mask].mean()-f1[mask].mean())*100:.1f} điểm")