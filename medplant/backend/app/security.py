"""Mã hóa mật khẩu, tạo/kiểm tra token và các dependency phân quyền."""
import base64
import hashlib
import hmac
import os
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from .config import SECRET_KEY, TOKEN_EXPIRE_HOURS
from .database import get_db
from .models import User

_ITER = 260_000


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, _ITER)
    return f"pbkdf2${_ITER}${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, it, salt, dk = stored.split("$")
        calc = hashlib.pbkdf2_hmac("sha256", password.encode(), base64.b64decode(salt), int(it))
        return hmac.compare_digest(calc, base64.b64decode(dk))
    except Exception:
        return False


def create_token(user: User, purpose: str = "access", hours: float = TOKEN_EXPIRE_HOURS) -> str:
    payload = {
        "sub": str(user.id),
        "purpose": purpose,
        "exp": datetime.now(timezone.utc) + timedelta(hours=hours),
    }
    if purpose == "reset":
        # token tự hết hiệu lực khi mật khẩu đã đổi
        payload["pw"] = user.password_hash[-12:]
    return jwt.encode(payload, SECRET_KEY, algorithm="HS256")


def decode_token(token: str, purpose: str = "access") -> dict:
    try:
        data = jwt.decode(token, SECRET_KEY, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(401, "Phiên đăng nhập không hợp lệ hoặc đã hết hạn")
    if data.get("purpose") != purpose:
        raise HTTPException(401, "Token không hợp lệ")
    return data


def _user_from_header(authorization: str | None, db: Session) -> User | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    data = decode_token(authorization.split(" ", 1)[1])
    user = db.get(User, int(data["sub"]))
    if not user:
        raise HTTPException(401, "Tài khoản không tồn tại")
    if user.status != "ACTIVE":
        raise HTTPException(403, "Tài khoản đã bị khóa")
    return user


def optional_user(authorization: str | None = Header(None), db: Session = Depends(get_db)) -> User | None:
    """Cho phép Khách (chưa đăng nhập)."""
    return _user_from_header(authorization, db)


def current_user(authorization: str | None = Header(None), db: Session = Depends(get_db)) -> User:
    user = _user_from_header(authorization, db)
    if not user:
        raise HTTPException(401, "Vui lòng đăng nhập")
    return user


def require_admin(user: User = Depends(current_user)) -> User:
    if user.role != "ADMIN":
        raise HTTPException(403, "Chỉ Admin được thực hiện thao tác này")
    return user
