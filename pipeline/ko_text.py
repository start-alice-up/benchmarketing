# 읽을 글 다듬기: 숫자·기호·영문 약어를 한글 발음으로 바꾼다.  음성 엔진이 숫자를 틀리게 읽는 것을 막는다.
#   from ko_text import speakable;  speakable("1,158억 달러(+103%)") → "천백오십팔억 달러 플러스 백삼 퍼센트"
# 화면 자막은 원래 글자를 그대로 쓰고, 음성 엔진에만 이 결과를 넘긴다.
import re

DIG = "영일이삼사오육칠팔구"
NATIVE1 = ["", "한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉"]
NATIVE10 = ["", "열", "스물", "서른", "마흔", "쉰", "예순", "일흔", "여든", "아흔"]
# 고유어 수로 세는 단위(한 개, 두 명 …)
NATIVE_UNITS = ["개", "명", "번", "살", "시", "가지", "달", "배", "잔", "곳", "마리", "권", "장", "대", "줄", "군데", "사람", "시간"]
LETTER = dict(zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "에이 비 씨 디 이 에프 지 에이치 아이 제이 케이 엘 엠 엔 오 피 큐 알 에스 티 유 브이 더블유 엑스 와이 제트".split()))
WORDS = {"AI": "에이아이", "ETF": "이티에프", "SEC": "에스이씨", "CEO": "씨이오", "IR": "아이알", "GPT": "지피티", "API": "에이피아이", "KOSPI": "코스피", "NASDAQ": "나스닥",
         "NVIDIA": "엔비디아", "META": "메타", "OK": "오케이", "PC": "피씨", "IT": "아이티", "S&P": "에스앤피", "10-Q": "텐큐", "10-K": "텐케이"}
SYMBOL_UNITS = {"%": "퍼센트", "$": "달러", "₩": "원", "㎡": "제곱미터", "km": "킬로미터", "kg": "킬로그램", "GB": "기가바이트", "MB": "메가바이트", "TB": "테라바이트"}


def sino(n: int) -> str:
    """한자어 수: 1158 → 천백오십팔"""
    if n == 0:
        return "영"
    out = ""
    for big, name in ((10 ** 16, "경"), (10 ** 12, "조"), (10 ** 8, "억"), (10 ** 4, "만"), (1, "")):
        q, n = divmod(n, big)
        if not q:
            continue
        s = ""
        for u, un in ((1000, "천"), (100, "백"), (10, "십"), (1, "")):
            d, q = divmod(q, u)
            if d:
                s += ("" if d == 1 and un else DIG[d]) + un
        out += ("" if s == "일" and name == "만" else s) + name
    return out


def native(n: int) -> str:
    """고유어 수(1~99): 2 → 두, 21 → 스물한"""
    if not 0 < n < 100:
        return sino(n)
    if n == 20:
        return "스무"
    return NATIVE10[n // 10] + NATIVE1[n % 10]


def _num(s: str) -> str:
    s = s.replace(",", "")
    if "." in s:
        a, b = s.split(".", 1)
        return sino(int(a or 0)) + " 점 " + "".join(DIG[int(c)] for c in b)
    return sino(int(s))


def speakable(text: str) -> str:
    t = text
    # 정해 둔 약어·표기
    for k in sorted(WORDS, key=len, reverse=True):
        t = re.sub(r"(?<![A-Za-z0-9])" + re.escape(k) + r"(?![A-Za-z])", WORDS[k], t)
    # 날짜 2026.11.17 / 2026-11-17 → 이천이십육년 십일월 십칠일
    def date(m):
        y, mo, d = int(m[1]), int(m[2]), int(m[3])
        return f"{sino(y)}년 {month(mo)} {sino(d)}일"
    t = re.sub(r"(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\.?", date, t)
    # 시각 09:10 → 아홉 시 십 분
    t = re.sub(r"(\d{1,2}):(\d{2})", lambda m: f"{native(int(m[1])) or '영'} 시" + (f" {sino(int(m[2]))} 분" if int(m[2]) else ""), t)
    # 범위 8~10월 → 팔월에서 시월
    t = re.sub(r"(\d+)\s*[~∼-]\s*(\d+)\s*월", lambda m: f"{month(int(m[1]))}에서 {month(int(m[2]))}", t)
    t = re.sub(r"(\d[\d,.]*)\s*[~∼]\s*(\d[\d,.]*)", r"\1에서 \2", t)
    t = re.sub(r"(\d+)\s*월", lambda m: month(int(m[1])), t)
    # 부호
    t = re.sub(r"\+\s*(?=\d)", "플러스 ", t)
    t = re.sub(r"(?<![\w가-힣])-\s*(?=\d)", "마이너스 ", t)
    t = re.sub(r"\$\s*(\d[\d,.]*)", r"\1달러", t)
    # 숫자 + 고유어 단위
    units = "|".join(sorted(NATIVE_UNITS, key=len, reverse=True))
    t = re.sub(rf"(?<![\d,.])(\d{{1,2}})\s*({units})(?!러|[가-힣]*월)", lambda m: f"{sino(int(m[1])) if m[2] == '시간' and int(m[1]) > 24 else native(int(m[1]))} {m[2]}", t)
    # 숫자 + 기호 단위
    for k, v in SYMBOL_UNITS.items():
        t = re.sub(r"(\d[\d,.]*)\s*" + re.escape(k) + r"(?![A-Za-z])", lambda m: _num(m[1].rstrip(".,")) + " " + v, t)
    # 남은 숫자(한자어 수). 뒤에 한글 단위가 붙으면 그대로 붙인다: 570억 → 오백칠십억
    t = re.sub(r"\d[\d,]*(?:\.\d+)?", lambda m: _num(m[0].rstrip(",")), t)
    # 남은 대문자 약어는 한 글자씩
    t = re.sub(r"\b[A-Z]{2,5}\b", lambda m: "".join(LETTER[c] for c in m[0]), t)
    t = t.replace("&", " 앤 ").replace("%", " 퍼센트")
    return re.sub(r"\s+", " ", t).strip()


def month(n: int) -> str:
    return {6: "유월", 10: "시월"}.get(n, sino(n) + "월")


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    for s in sys.argv[1:] or ["1년 만에 매출이 570억에서 1,158억 달러, 두 배라며.", "분기보고서 10-Q에 내부통제 관련 문구가 들어갔어요.", "+103% 올랐고 발표는 2026.11.17이에요.",
                              "올해 8~10월 3분기 매출", "AI 토큰 10억 개를 무료로, 3명까지 12월 31일 09:10 마감", "4.6자/초 · ETF 2개 · $20 · 100,000원 · 1만 5천 원"]:
        print(s, "→", speakable(s))
