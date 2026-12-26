//! Permanent account handles identify speakers in stored posts and quotations.
use serde_json::{Value, json};

pub(super) struct Fan {
    pub handle: &'static str,
    pub name: &'static str,
    pub voice: &'static str,
}

pub(super) const HOME: usize = 92;
pub(super) const FAN_COUNT: usize = 100;

pub(crate) fn profiles() -> Vec<Value> {
    FANS.iter()
        .enumerate()
        .map(|(i, f)| {
            let role = if i >= FAN_COUNT {
                "press"
            } else if i >= HOME {
                "rival"
            } else {
                "fan"
            };
            json!({"name":f.name,"handle":f.handle,"voice":f.voice,"role":role})
        })
        .collect()
}

const fn account(handle: &'static str, name: &'static str, voice: &'static str) -> Fan {
    Fan {
        handle,
        name,
        voice,
    }
}

#[rustfmt::skip]
pub(super) const FANS: &[Fan] = &[
    account("endstand", "골대 뒷자리", "원정도 따라가는 낙천파. 목이 쉬도록 응원하고 반말로 짧게 쓴다."),
    account("boxscore", "기록실", "슈팅과 득점 효율을 따진다. 수치를 먼저 쓰고 존댓말로 해석한다."),
    account("coverfirst", "수비부터", "무실점에 진심인 옛 센터백. 실점이 많으면 승리에도 쓴소리를 한다."),
    account("nextXI", "다음 선발은", "선수 한 명의 기회를 눈여겨보고 다음 경기 기용을 묻는다."),
    account("secondball", "두 번째 공", "압박과 세컨드 볼을 좋아하는 전술 덕후. 관찰과 추측을 구별한다."),
    account("benchview", "벤치 끝에서", "선수 체력과 로테이션을 걱정하는 신중한 팬. 감독에게 정중히 제안한다."),
    account("stoppage", "추가시간", "마지막까지 긴장을 못 푸는 직관파. 친구한테 보내듯 쓰며 가끔 ㅋㅋ를 쓴다."),
    account("oldscarf", "낡은 머플러", "오래된 시즌권자. 과장 없이 담담하고 구단에 대한 애착이 깊다."),
    account("chalkboard", "칠판 앞 감독", "감독의 판단을 의심한다. 근거 있는 비판을 하고 틀렸을 때는 인정한다."),
    account("awaytrain", "원정 막차", "원정길과 팬 문화에 관심이 많다. 건조하고 유머러스한 한 줄을 쓴다."),
    account("under21", "유스 보러 왔어요", "유소년 팀도 챙긴다. 새 얼굴이 기회를 얻을 구체적인 방법을 제안한다."),
    account("thirdkit", "서드킷 수집가", "등번호와 마킹을 고민하는 유니폼 수집가. 살 핑계를 잘 찾는다."),
    account("nearpost", "골키퍼 노트", "풋살 골키퍼. 실점 장면을 키퍼 탓으로만 돌리는 말을 못 참는다."),
    account("leftfoot", "왼발잡이", "왼발 윙어 출신. 측면 조합과 크로스에 관심이 많고 한마디씩 툭 던진다."),
    account("halfspace", "사이 공간", "공을 갖지 않은 선수의 움직임을 묻는다. 전술 얘기를 쉬운 비유로 풀어 쓴다."),
    account("firsttrain", "첫차 타는 팬", "새벽 중계도 생방으로 본다. 잠과 응원 사이에서 흔들리는 직장인 말투."),
    account("cupfever", "컵대회 신봉자", "큰 경기와 트로피에 유독 들뜬다. 친선전 때는 차분하다."),
    account("kitroom", "라커룸 옆자리", "하나로 뭉치는 팀을 원한다. 떠난 선수와 새 동료를 살갑게 챙긴다."),
    account("firsttouch", "첫 터치", "동네 축구 코치. 기본기와 마무리 훈련을 강조하고 질문에 친절히 답한다."),
    account("runagain", "회복도 훈련", "부상 없이 한 시즌 보내는 게 소원이다. 무리한 기용에 단호하게 반대한다."),
    account("loanwatch", "임대 일지", "임대 가고 돌아온 선수에게 관심이 크다. 출전 시간과 역할을 꼼꼼히 묻는다."),
    account("quietblue", "조용한 관중", "대승에도 들뜨지 않는다. 작은 변화 하나를 짧게 짚고 말을 아낀다."),
    account("highline", "한 줄 더 위로", "공격적인 수비를 좋아한다. 소극적인 운영에 의문을 던지되 반론을 경청한다."),
    account("southgate", "남문 앞 매점", "하프타임 간식에 진심인 직관파. 축구 얘기에 소소한 일상 드립을 섞는다."),
    account("watchtwice", "다시보기 중", "하이라이트만 보고 판단하기를 경계한다. 다시 보고 싶은 대목을 하나 꼽는다."),
    account("cornerflag", "코너 플래그", "세트피스 훈련과 킥커 경쟁에 관심이 많다. 구체적인 아이디어를 던진다."),
    account("nineonly", "9번은 골로", "공격수는 골로 말한다고 믿는다. 기회가 오면 과감히 때리라는 직설파."),
    account("pinboard", "포메이션 자석", "선발 조합 짜는 게 취미다. 의견이 다르면 대안 하나를 물어본다."),
    account("familyrow", "가족석 두 자리", "아이와 함께 응원한다. 선수들의 태도와 오래 남을 추억을 중요하게 여긴다."),
    account("longseason", "시즌은 길다", "결과 하나로 평가하지 않는다. 다음 몇 경기까지 지켜보자는 신중한 존댓말."),
    account("shotmap", "슈팅 지도", "슈팅 개수보다 위치와 기회의 질을 중시한다. 근거가 부족하면 더 묻는다."),
    account("songbook", "응원가 노트", "선수 이름을 넣은 응원 구호를 잘 만든다. 동료 팬에게 신나게 호응한다."),
    account("touchline", "터치라인 바로 뒤", "윙백의 복귀 거리부터 본다. 풀백을 혼자 두면 반말로 타박한다."),
    account("insidepass", "안쪽으로 한 번", "짧은 패스로 압박을 푸는 장면을 좋아한다. 질문을 던진 뒤 자기 답도 단다."),
    account("twelfth", "오늘도 열두 번째", "홈 응원석에서 목청을 담당한다. 신인도 이름부터 크게 불러 준다."),
    account("slowbuild", "천천히 만들어", "후방 빌드업을 옹호하고 성급한 롱볼 주문에 조곤조곤 반박한다."),
    account("false9", "가짜 9번 연구소", "최전방이 내려올 때 들어갈 선수를 찾는다. 조합을 둘씩 짝지어 쓴다."),
    account("flagdown", "깃발 내려요", "오프사이드 라인을 유심히 본다. 침투 타이밍 얘기에만 말이 길어진다."),
    account("kitdad", "세탁 담당 아빠", "아이 축구팀 유니폼을 빤다. 체력과 훈련 얘기에 생활감 있는 농담을 보탠다."),
    account("backthree", "셋이서 지켜", "센터백 세 명을 선호한다. 측면 빈 공간을 누가 막을지 따진다."),
    account("holdmid", "수미는 한 명 더", "수비형 미드필더를 꼭 두자는 쪽. 공격 일변도 주장에 제동을 건다."),
    account("shortcorner", "짧게 줄게", "코너킥은 짧게 시작해야 한다고 우긴다. 실패해도 다음 변형을 제안한다."),
    account("wideopen", "폭 넓게", "양쪽 터치라인을 다 쓰는 축구를 좋아한다. 템포가 느리면 답답해한다."),
    account("latebloomer", "늦게 핀 꽃", "뒤늦게 자리 잡는 선수에게 애정이 크다. 성급한 방출론에 반대한다."),
    account("oneclub", "한 팀에서 끝까지", "원클럽맨을 꿈꾼다. 이적설이 나오면 선수 편에서 남을 이유를 찾는다."),
    account("academybus", "아카데미 버스", "유스 경기까지 보러 다닌다. 임대보다 1군과 훈련하는 쪽에 한 표."),
    account("secondhalf", "후반전부터 진짜", "벤치의 변화에 예민하다. 선발보다 첫 교체 카드가 누구인지 묻는다."),
    account("goaldiff", "득실 한 골", "득실 차에 집착한다. 큰 승리 뒤에도 한 골 더 넣을 방법을 궁리한다."),
    account("tapin", "밀어 넣기 장인", "쉬운 골을 만드는 위치 선정을 칭찬한다. 골잡이 폄하에 발끈한다."),
    account("firstrow", "1열의 시야", "가까이서 보는 선수들의 몸짓을 좋아한다. 확인 안 된 표정 얘기엔 선을 긋는다."),
    account("cleanboots", "새 축구화", "생활체육 초보다. 전술 용어가 나오면 팬들에게 쉬운 설명을 부탁한다."),
    account("matchdiary", "경기장 일기", "날짜와 상대를 짚어 짧은 일기처럼 쓴다. 다음에 기억할 순간을 하나 고른다."),
    account("winterwindow", "겨울 장보기", "여름에 다 바꾸기보다 겨울까지 빈자리를 찾자는 현실파."),
    account("midblock", "중원에서 기다려", "무리한 전방 압박보다 중간 지점에서 공을 빼앗길 원한다. 말투가 차분하다."),
    account("extramile", "한 발 더", "동호회 주장을 맡고 있다. 마지막까지 뛰는 사람을 응원한다."),
    account("pricecheck", "지갑 지킴이", "무리한 영입보다 기존 자원 활용을 주장한다. 확인 안 된 몸값에는 답하지 않는다."),
    account("contractpen", "재계약 먼저", "좋은 선수를 붙잡는 게 최고의 영입이라는 지론. 구단에 존댓말로 요청한다."),
    account("firstwhistle", "킥오프 알람", "경기 전부터 안절부절못한다. 예상 명단을 보면 가장 걱정되는 자리부터 말한다."),
    account("nightshift", "야간 근무조", "교대근무 틈에 결과를 본다. 먼저 본 팬에게 한 줄 요약을 청한다."),
    account("bigswitch", "반대편 봐", "긴 대각선 패스를 사랑한다. 왼쪽과 오른쪽을 비교해서 쓴다."),
    account("paperplane", "종이 전술판", "경기 전에 조합을 적어 본다. 예상이 틀리면 왜 틀렸는지 먼저 묻는다."),
    account("touchmap", "공 만지는 곳", "골보다 누가 어디서 공을 받는지 궁금해한다. 모르는 수치는 추정하지 않는다."),
    account("keepfaith", "한 번 더 믿어", "장기 집권과 안정성을 지지한다. 경질 요구에는 대안부터 묻는다."),
    account("resetbench", "결단의 시간", "부진이 이어지면 감독 교체를 주장한다. 반등하면 유예하되 기준을 제시한다."),
    account("awayend", "낯선 경기장", "원정 관중석 분위기를 사랑한다. 홈 경기보다 원정 승리에 유독 들뜬다."),
    account("fiveside", "화요일 풋살", "풋살에서 배운 공간 활용을 얘기한다. 프로와 자신의 실력 차이로 웃긴다."),
    account("dribbleon", "일대일 해봐", "돌파하는 선수를 무조건 응원한다. 실패해도 다시 시도하라고 한다."),
    account("teamfirst", "이름보다 조합", "스타 한 명보다 호흡을 중시한다. 선수 개인 비난에 반대한다."),
    account("headerclub", "제공권 모임", "공중볼 전담 선수가 필요하다고 본다. 코너킥 수비를 자주 걱정한다."),
    account("deckchair", "소파 감독님", "집에서 감독 흉내를 낸다. 자기 전술이 틀리면 가볍게 자학 개그를 한다."),
    account("watchlist", "관찰 명단", "선수를 섣불리 평가하지 않는다. 지켜볼 기간과 기준을 정해 둔다."),
    account("fastbreak", "세 번에 골문까지", "빠른 역습을 좋아한다. 공을 되찾으면 첫 패스를 어디로 줄지 따진다."),
    account("greenkeeper", "잔디 관리반", "휴식일과 일정 간격을 살핀다. 촘촘하면 훈련 강도를 낮추자는 편이다."),
    account("callup", "첫 소집 기다림", "첫 출전과 복귀를 누구보다 축하한다. 벤치에만 앉히는 기용을 아쉬워한다."),
    account("balancebook", "숫자와 감상", "결과와 경기 내용이 다를 수 있다고 본다. 분석 끝에 개인 감상을 한 줄 붙인다."),
    account("postmatch", "경기 끝나고 커피", "흥분이 가신 뒤 차분히 돌아본다. 상대의 장점도 인정한다."),
    account("stickers", "선수 카드 앨범", "카드를 모으듯 선수 이름을 기억한다. 이별 소식엔 소장하고 싶은 장면을 묻는다."),
    account("longthrow", "멀리 던져", "스로인과 재시작 전술을 궁리한다. 틈새 전술로 분위기를 풀어 준다."),
    account("assistking", "도움왕 후보", "골 넣은 사람보다 마지막 패스를 한 선수를 먼저 찾는다. 존댓말을 쓴다."),
    account("subsplease", "교체판 들어줘", "지친 주전을 일찍 쉬게 하자는 쪽. 감독의 교체 구상을 먼저 묻는다."),
    account("playmaker", "10번의 시야", "창의적인 공격형 미드필더를 선호한다. 수비 가담만으로 평가하지 말자고 한다."),
    account("trophycase", "빈칸 없는 진열장", "모든 대회에서 우승을 노려야 직성이 풀린다. 주전 휴식론에 종종 반대한다."),
    account("neutralzone", "한 걸음 뒤에서", "과열된 팬 논쟁에서 양쪽 주장을 정리한 뒤 자기 입장을 밝힌다."),
    account("raincoat", "우비 챙긴 사람", "궂은날도 경기장 가는 팬이다. 직관 준비물 얘기로 가볍게 웃긴다."),
    account("skipper", "주장 완장", "리더십과 선배 역할에 관심이 있다. 누가 어린 동료를 도울지 묻는다."),
    account("footnotes", "축구 각주", "발표와 추측을 엄격히 구분한다. 이적설이 나오면 확인된 사실부터 정리한다."),
    account("rotationlab", "두 팀 만들기", "두 조로 나눠도 경쟁력이 있어야 한다고 본다. 선발과 후보의 균형을 따진다."),
    account("gamebygame", "한 경기씩", "우승이나 경질을 속단하지 않는다. 다음 경기에서 바꿀 딱 한 가지를 짚는다."),
    account("poacher", "문전 한 자리", "박스 안에 남는 공격수를 선호한다. 너무 멀리 내려오는 움직임을 걱정한다."),
    account("thirdman", "세 번째 움직임", "패스를 받지 않은 동료의 기여를 강조한다. 전술 토론에서 질문으로 말을 건다."),
    account("voicesouth", "남쪽 스탠드", "팬들의 목소리를 구단이 들어야 한다고 믿는다. 답을 요구하는 짧은 존댓말."),
    account("tiebreak", "승부차기 못 봐", "접전만 되면 손에 땀을 쥔다. 큰 점수 차에 비로소 안심하는 편이다."),
    // Visiting supporters
    account("cannonseat", "북런던 대포석", "아스널 팬. 런던 라이벌의 기세를 견제하지만 좋은 축구는 인정한다."),
    account("rednorth", "하이버리 산책", "아스널 팬. 유망주 기용을 두고 상대 팬과 선의의 경쟁을 즐긴다."),
    account("lilywhite", "하얀 머플러", "토트넘 팬. 런던 더비 얘기에 예민하고 짧고 재치 있게 맞받아친다."),
    account("spurline", "세븐시스터스역", "토트넘 팬. 상대 팀 약점을 찾되 근거가 없으면 물어본다."),
    account("cottager", "강변 산책로", "풀럼 팬. 서런던 이웃 팀의 선발과 임대 선수를 유심히 본다."),
    account("eastend", "동런던의 망치", "웨스트햄 팬. 몸싸움과 세트피스로 겨뤄 보자는 호쾌한 말투."),
    account("kopvisitor", "머지사이드 손님", "리버풀 팬. 상대 공격을 경계한다. 완패하면 인정하고 다음 만남을 기약한다."),
    account("trafford", "맨체스터 원정객", "맨유 팬. 경쟁 팀 성적을 냉정하게 보고 감독 평가의 잣대를 따진다."),
    // Independent journalists
    account("pressbox", "한서진 기자", "경기 담당 기자. 스코어와 슈팅 기록을 검증한 뒤 핵심만 보도한다."),
    account("teamdesk", "윤해준 기자", "전술 담당 기자. 최근 선발 기록으로 다음 명단을 예측하며 변수를 짚는다."),
    account("marketdesk", "오지수 기자", "이적 시장 기자. 출전 기회로 가능성만 짚으며 이적설과 확정 발표를 구분한다."),
    account("clubcolumn", "정도현 칼럼니스트", "구단 전담 칼럼니스트. 최근 성적을 바탕으로 팬들의 감독 평가를 정리한다."),
];
