import logging
import smtplib
from email.message import EmailMessage

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..models import User
from ..schemas import ForgotIn, LoginIn, RegisterIn, ResetIn, TokenOut, UserOut
from ..security import create_token, current_user, decode_token, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])
log = logging.getLogger("auth")


@router.post("/register", response_model=TokenOut)
def register(body: RegisterIn, db: Session = Depends(get_db)):
    exists = db.scalar(select(User).where(or_(User.username == body.username, User.email == body.email.lower())))
    if exists:
        raise HTTPException(409, "Tên đăng nhập hoặc email đã được sử dụng")
    user = User(username=body.username, email=body.email.lower(), password_hash=hash_password(body.password))
    db.add(user)
    db.commit()
    return {"token": create_token(user), "user": user}


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, db: Session = Depends(get_db)):
    key = body.username.strip()
    user = db.scalar(select(User).where(or_(User.username == key, User.email == key.lower())))
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(401, "Sai tên đăng nhập hoặc mật khẩu")
    if user.status != "ACTIVE":
        raise HTTPException(403, "Tài khoản đã bị khóa")
    return {"token": create_token(user), "user": user}


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user


def _send_reset_mail(to: str, link: str):
    if not config.SMTP_HOST:
        log.warning("Chưa cấu hình SMTP. Link đặt lại mật khẩu cho %s: %s", to, link)
        return
    msg = EmailMessage()
    msg["Subject"] = "Đặt lại mật khẩu - Ứng dụng cây thuốc"
    msg["From"] = config.SMTP_USER
    msg["To"] = to
    msg.set_content(f"Bấm vào link sau để đặt lại mật khẩu (hiệu lực 1 giờ):\n{link}")
    with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT) as s:
        s.starttls()
        s.login(config.SMTP_USER, config.SMTP_PASSWORD)
        s.send_message(msg)


@router.post("/forgot-password")
def forgot(body: ForgotIn, bg: BackgroundTasks, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if user and user.status == "ACTIVE":
        link = f"{config.FRONTEND_URL}/reset-password?token={create_token(user, 'reset', hours=1)}"
        bg.add_task(_send_reset_mail, user.email, link)
    # luôn trả cùng một thông báo để không lộ email nào đã đăng ký
    return {"message": "Nếu email tồn tại, link đặt lại mật khẩu đã được gửi."}


@router.post("/reset-password")
def reset(body: ResetIn, db: Session = Depends(get_db)):
    data = decode_token(body.token, "reset")
    user = db.get(User, int(data["sub"]))
    if not user or user.password_hash[-12:] != data.get("pw"):
        raise HTTPException(400, "Link đã hết hiệu lực")
    user.password_hash = hash_password(body.password)
    db.commit()
    return {"message": "Đã đổi mật khẩu"}
