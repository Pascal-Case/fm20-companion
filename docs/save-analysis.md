# FM20 세이브 분석용 JSON

FM 20.4.4 로컬 저장본에서 경기와 선수 기록을 읽는다. 대시보드나 FM 창을 열 필요가 없다. 최초 구단 식별에는 FM 문서 폴더에 내보낸 같은 경력의 선수단 HTML이 필요하다. 게임을 저장하지 않은 상태의 설정이나 경기 내용은 반영되지 않는다.

```powershell
.\fm20-companion.exe --analyze-save
if ($LASTEXITCODE) { throw '세이브 분석 실패' }
$root = if ($env:FM20_COMPANION_DATA) { $env:FM20_COMPANION_DATA } else { Join-Path $env:LOCALAPPDATA 'FM20Companion' }
$data = Get-Content -Raw -Encoding utf8 (Join-Path $root 'save_analysis.json') | ConvertFrom-Json -Depth 80
$data.players | Where-Object team_id -eq $data.club_id | Select-Object name, uid, ca, pa, @{n='pace';e={$_.profile.attributes.pace}}
```

한 번 실행하면 최신 로컬 저장본을 읽고 별도 파일인 `save_analysis.json`을 교체한다. 이 모드는 화면 캡처, 수집기 캐시 갱신, 이력 DB 쓰기를 하지 않는다. 실패 시 이전 파일이 남으므로 종료 코드와 `source`, `year`, `day_code`, `file_modified_unix_ms`를 확인한다. 일반 수집기에서도 같은 파서가 `save_squad.json`에 확장 필드를 기록한다. 기존에 실행 중인 구버전에는 자동 적용되지 않는다.

`.\fm20-companion.exe --analyze-save "경력.fm" --output "결과.json"`으로 분석할 세이브와 새 출력 파일을 지정할 수 있다. 두 옵션은 각각 생략할 수 있다. 명시한 입력을 읽지 못해도 다른 세이브로 전환하지 않는다. 직접 지정한 출력은 기존 파일과 수집기 전용 이름을 거부한다. 기준 선수단은 수집기가 보관한 명단을 먼저 대조하고, 일치하지 않으면 문서 폴더의 HTML을 대조한다. 사용된 파일명은 `baseline`에 남는다.

## 선수 식별과 소속

- `player_schema = 1`이며 `players[].uid`는 저장본에서 쓰는 식별자다. 같은 경력의 `history.matches[].lineup[].uid`와 직접 조인한다. 화면 ID와 일괄 변환하지 않는다.
- `name`은 기준 명단의 표시명을 우선하고 신규 선수는 별칭 또는 본명을 쓴다. `identity.full_name`, `common_name`, `baseline`, `linked_teams`를 함께 제공한다. 동명이인은 이름만으로 연결하지 않는다.
- `team_id`는 현재 뛰는 팀, `club_id`는 기준 명단 과반의 계약 참조와 1군 소속을 대조해 추정한 대표 팀 번호다. 둘 다 이 세이브 안에서만 사용한다. 전체 행 수를 현역 1군 인원으로 쓰면 안 된다.
- 명단 HTML은 최초 식별에 쓰며 이름·나이 대조가 75% 미만이면 갱신을 보류한다. 동명이인이나 장기 경과로 대조가 어려우면 최신 명단이 필요하다. 새 선수는 현재 팀과 선수별 계약 참조를 검색해 추가한다. 기존 명단에만 남은 선수도 과거 경기 조인을 위해 보존한다.

| identity.relation | 해석 |
| --- | --- |
| first_team | 현재 대표 팀에 배정 |
| other_squad_candidate | 대표 팀 참조만 있으나 다른 팀에서 뜀. 유소년·리저브 후보 |
| loan_out_candidate | 첫 계약 참조가 대표 팀이고 다른 현재 팀 참조도 있음 |
| future_link_candidate | 마지막 참조가 대표 팀이고 현재 다른 팀 소속 |
| external_link | 여러 팀과 연결되어 유형 불확실 |
| baseline_only | 기준 명단에서만 발견. 방출 여부 별도 확인 필요 |
| unknown | 구단 판단 보류 |

계약 연결 순서만으로 임대, 이적 확정, 합류일을 단정하지 않는다. 계약과 이적 거래의 세부 상태는 추가 검증 대상이다.

## 능력치와 선호 플레이

- `profile.positions`는 15개 위치별 숙련도다. `profile.attributes`는 양발, 골키퍼 항목, 꾸준함·중요 경기·부상 빈도를 포함해 최대 52개 값이다. 저장된 1~100 값을 5로 나눠 가까운 1~20 정수로 변환했다. 양발은 각각 읽는다. 값의 차이가 작을 때 주발을 단정하지 않는다.
- `profile.trait_bits`는 켜진 비트 번호 전체, `trait_hints`는 기존 선수 기록과 비교한 잠정 해석만 제공한다. 해석되지 않은 번호를 선호 플레이 없음으로 간주하지 않는다. `height_cm`는 범위를 벗어나면 null이다.
- 위치와 능력치 배열이 검증을 통과하지 못한 경우 `profile`은 null이다. 알 수 없는 값은 0으로 채우지 않는다. 부상 빈도는 현재 부상 위험과 다르다. 컨디션과 경기 감각의 해석은 P3 항목을 따른다.
- 경기 자료는 `history.warning`, `history.skipped`를 먼저 확인한다. `starting_role`은 경기 포지션이며 개인 역할과 임무를 뜻하지 않는다. 과거 경기와 조인한 프로필은 최신 저장 시점의 값이다.

생성된 자료에는 개인 경력과 선수 정보가 포함되므로 원본 세이브와 함께 로컬에서 관리한다.

## 경기 통계와 전술 설정 (P1)

`history.schema = 4`는 P1 통계와 P2 이벤트를 포함한다. `history.matches`는 최근 경기부터 정렬한다. 각 경기의 `sides[us]`가 우리 팀이며 `sides[1-us]`가 상대다. 대회와 시기를 먼저 구분하고 `recorded_preset.name`으로 전술별 표본을 나눈다.

- 양 팀의 `sides[].detail`에 전반·후반·연장 전후반 슈팅, 차단 슈팅, 결정적 기회, 반쪽 기회, 골대, PK, 코너킥, 프리킥, 스로인, 파울, 오프사이드, 카드, 태클, 공중볼, 가로채기를 기록한다. 크로스와 키패스는 선수 기록의 합이다.
- `lineup[].detail`은 우리 팀 명단의 개인 통계다. 미출전 선수는 `played`로 제외한다. `starting_slot`과 `last_slot`은 좌우를 포함한 위치다. 예를 들어 STCL은 왼쪽 중앙 공격수다. 선발 역할은 해당 경기 전술의 `positions[].position`으로 연결한다.
- `mismatches`에서 선수 합계와 팀 수치의 차이를 확인한다. 특히 `headers`와 `player_headers`가 다르면 팀 기준과 개인 기준을 구분한다. 기간별 슈팅 합이 맞지 않으면 해당 팀의 상세치는 null이다. `possession_pct_estimate`는 점유 시간 후보값의 양 팀 비율이다.
- `shot_codes`, `goal_codes`는 [원시 코드, 개수]의 목록이다. 자책골로 얻은 득점은 `own_goals_for`로 분리한다. 원시 코드만으로 슈팅 좌표, 세트피스 득점이나 실점 원인을 판정하지 않는다.
- `tactical_settings.slots`는 저장 시점의 구단 전술이다. `selected_index_hint`는 0부터 센다. 각 경기의 `recorded_preset`은 그 경기 기록에서 찾은 전술이다. `preset_matches_opening`은 선발 11개 위치가 전술과 일치하는지만 표시한다. 경기 중 지침 변경이나 교체 후 역할까지 보장하지 않는다.
- `team_bits`, `role_code`, `duty_code`, `instruction_bits`에 원시 설정을 남긴다. 개인 지침은 선택한 역할 행만 읽으며 null은 행을 찾지 못한 경우이고 빈 배열은 추가 비트가 없는 경우다. 역할 기본 지침은 별도로 복원하지 않는다. `setting_14_code`는 의미 미확정이다.
- 세이브 구조와 기존 기록을 대조한 결과이며 일부 통계 항목명과 모든 `hint`는 잠정 해석이다. 알 수 없는 비트가 있으면 해석된 지침 목록만으로 동일한 전술이라고 판단하지 않는다.

```powershell
$data.history.matches | Group-Object { $_.recorded_preset.name } | ForEach-Object {
    $team = $_.Group | ForEach-Object { $_.sides[$_.us] }
    [pscustomobject]@{
        Tactic = $_.Name
        Games = $_.Count
        Goals = ($team.score | Measure-Object -Sum).Sum
        ClearCut = ($team.detail.clear_cut_chances | Measure-Object -Sum).Sum
    }
}
```

## 세트피스와 경기 이벤트 (P2)

### 세트피스 배치

- `tactical_settings.slots[].set_pieces`는 현재 전술별 루틴, `history.matches[].recorded_preset.set_pieces`는 해당 경기에 저장된 루틴이다. `flank`, `kind`, `attacking`, `number`로 구분한다. 좌우 코너, 직접 프리킥, 스로인, 간접 프리킥 3개 그룹을 읽는다. 간접 프리킥 3개는 세부 구역의 의미가 미확정이라 순서로 구분한다.
- `delivery_code`와 `assignments[].code`에 원시 코드가 있다. `delivery_hint`, `assignments[].hint`는 기존 전술 지침서와 대조한 일부 공격 배치 해석이다. 수비 배치와 미해독 임무는 위치별 코드와 `parameters`를 보존한다. 실제로 실행된 루틴의 번호 및 해당 순간의 담당 선수는 이 정보로 확정할 수 없다.
- `tactical_settings.set_piece_takers`는 현재 감독 설정의 좌우 12개 키커 순번 목록이다. 선수의 `reference`는 해당 저장본 내부 번호다. 명단에서 한 명으로 확인되는 경우에만 UID와 이름을 연결한다. 과거 경기에 현재 순번을 소급하지 않는다. 승부차기 및 PK 순번은 미포함이다.

### 슈팅과 득실점

- `history.matches[].shot_events`에 양 팀 슈팅이 경기 내부 시각인 `tick` 순서로 들어간다. `side`, `uid`, `player`, `code`로 구분한다. `minute_zero_based`와 `second`는 슈팅 시계이며 공식 득점 시각은 `goals[].minute`과 `added`로 읽는다. 두 시각은 공의 이동과 추가 시간 때문에 다를 수 있다.
- `goalmouth`는 골문 중심 기준 가로 위치와 지면 기준 높이로 추정한 실수 두 개다. 부호의 관찰 방향은 미확정이다. 슈팅을 찬 피치 좌표나 xG 분석에 쓰지 않는다. 두 값이 모두 0이거나 범위가 맞지 않으면 null이다. 슈팅과 최종 골의 값은 굴절 등으로 다를 수 있어 따로 보존한다.
- `goals[].scorer_uid`와 `path.assist_uid`가 득점자와 도움 선수다. 자책골은 득점이 올라간 팀의 반대쪽 선수가 기록한다. `goal_index`와 `path.shot_index`는 각각 한 경기의 득점과 슈팅 배열을 가리키며 0부터 시작한다. 득점은 득점자, 팀, 종류, 시각, 코드 및 개인별 도움 합계를 대조한다. 자책골에는 슈팅을 강제로 연결하지 않는다.
- `path.distance_hint`는 득점 거리 후보값이다. PK 표본은 모두 11이었다. 단위와 거리 기준점은 미확정이다. `path.flags`는 득점 이벤트 안의 비트 번호, `goal_code`는 골문 분류 코드다.
- `path.route_hint`의 자책골과 PK는 득점 종류에서 읽는다. 나머지는 과거 게임 집계와 비교한 잠정 분류다. 여러 플래그가 있으면 코너킥(69), 프리킥(70), 크로스(72), 짧은 패스(71), 실수(75), 스루패스(76) 순으로 하나를 선택한다. 같은 표본의 합계 일치는 개별 골의 경로를 검증하기에 부족하다. 77·78 등 미확인 비트를 스로인으로 간주하지 않는다.
- 슈팅 행과 팀별 집계가 불일치하면 `shot_events`가 null이다. 득점 연결이나 도움 합계 검증에 실패하면 경기 전체의 `path`를 비워 두고 슈팅 및 기존 경기 정보를 유지한다. `path`가 있고 `route_hint`만 null이면 경로 미분류다. 단일 득점 이벤트로 직전 패스 전체, 역습 여부, 수비선 위치까지 복원할 수 없다.

```powershell
$data.history.matches | ForEach-Object {
    $game = $_
    foreach ($goal in $game.goals) {
        [pscustomobject]@{
            Date = $game.date
            ForUs = $goal.side -eq $game.us
            Scorer = $goal.scorer
            Assist = $goal.path.assist
            RouteHint = $goal.path.route_hint
            Formation = $game.recorded_preset.name
        }
    }
}
```

## 훈련과 선수 관리 (P3.1)

`management.schema`는 6이며 `management.parser_version`은 판독한 앱 버전이다. `management.as_of`는 저장 시점의 기준일이며 `year`, `day_code`와 같다. `as_of_source`가 `save_game_summary`이면 게임 화면과 대조한 요약 날짜를 사용했다. 요약이 손상됐거나 `game_info`와 같은 날 또는 다음 날로 확인되지 않으면 `game_info`로 돌아간다. 이 경우 화면보다 하루 앞선 날짜로 집계될 수 있다. 선수별 자료는 `players[].management`에서 읽는다. 이전 저장본에는 이 필드가 없을 수 있다. 정적 HTML 내보내기에서는 팀과 선수의 관리 정보를 모두 제외한다.

### 훈련 달력과 멘토링

- `management.training`이 null이면 `management.training_error`에서 미지원 구조, 구단 불일치, 손상 또는 자료 누락 등의 사유를 확인한다. 버전 25에서 검증된 두 가지 헤더 구조와 주 시작일 7일 간격을 확인한다. 달력 판독이 실패해도 개인 훈련 등 다른 자료를 유지한다.

- `management.training.weeks[]`에는 시작일 `start`, 주간 훈련명 `name`, 연속 7일의 하루 세 슬롯 `sessions[0..6][0..2]`가 들어 있다. 주간 훈련명은 날짜 변경 후에도 남을 수 있다. 주간 경기 수는 실제 경기 슬롯과 경기 기록으로 확인한다. 미래 일정은 변경될 수 있다.
- FM 달력에서 날짜와 세션 순서를 대조한 코드와 기존 판독값을 아래에 정리했다. 별표(＊)는 FM 기본 일정의 배열로 추정한 이름이다. 직접 지정한 이름이 있으면 우선 표시한다. 처음 보는 코드는 숫자로 유지한다.

| 코드 | 세션 | 코드 | 세션 | 코드 | 세션 |
|---|---|---|---|---|---|
| 0 | 전체 | 1 | 필드 선수 | 2 | 공격 |
| 3 | 점유율 | 4 | 수비 | 5 | 전술 |
| 6 | 신체 | 7 | 지구력＊ | 8 | 몸싸움＊ |
| 9 | 신속함＊ | 10 | 회복 | 11 | 휴식 또는 빈 시간 |
| 12 | 이동 | 13 또는 14 | 경기 | 16 | 골키퍼 |
| 100 | 경기 전술 | 101 | 팀워크 | 102 | 수비 형태 |
| 103 | 공격 시 움직임 | 104 | 실전 연습 | 105 | 경기 사전 검토 |
| 200 | 측면 공격 | 201 | 신중한 공격 | 202 | 다이렉트 공격 |
| 203 | 압박 수비 | 204 | 수비 재정비 | 205 | 측면 수비 |
| 206 | 쉐도우 플레이 공격 | 207 | 쉐도우 플레이 수비 | 208 | 마무리 시도 |
| 209 | 기회 창출 | 210 | 공 점유＊ | 211 | 볼 배급 |
| 212 | 공수전환 - 압박 | 213 | 공수전환 - 제한＊ | 214 | 땅볼 수비 |
| 215 | 공중볼 수비 | 220 | 중첩된 공격 | 221 | 앞으로 나아가서 수비 |
| 222 | 수비 진영에서 플레이 | 300 | 세트 플레이 방식 | 302 | 코너킥 공격 |
| 305 | 페널티킥＊ | 401 | 팀 결속력＊ | | |

- ‘신체’의 경기 없는 주에서 화요일 첫 세션(7), 수요일 두 번째(9), 목요일 첫 번째(8)를 대조했다. ‘점유율’에서 211 앞의 210과 212 뒤의 213을 대조했다.
- ‘큰 경기 대비’의 주 1경기 일정에서 207·206 다음 날의 첫 세션을 305로 추정했다. ‘전술 훈련 - 중간’의 주 2경기 일정에서 경기일을 맞춰 6·5 다음 세션을 401로 추정했다. 이동이나 경기 변경으로 기본 일정과 다를 수 있다.

- `management.training.groups.mentoring[]`은 조 번호, 그룹명, 멤버 목록이다. 멤버 순서만으로 멘토나 영향력을 판정하지 않는다. `groups.added_units[]`는 공격·수비·골키퍼 훈련에 추가된 선수 후보만 담는다. 구단 전체의 훈련조 구성은 알 수 없다.
- 멤버의 `reference`는 해당 저장본 안의 연결 번호다. 저장본 사이의 비교에는 `uid`를 사용한다. 연결이 안 되면 이름과 UID는 null이다. 그룹 구조를 읽지 못해도 달력은 유지한다.
- `players[].management.training`에는 개별 훈련 역할 후보 `role_hint`, 전체 역할 기록 `role_records`, 추가 집중 코드 `focus_code`와 명칭 후보 `focus_hint`가 있다. 역할은 표시 쌍이 [0, 59]인 항목 중 시작일이 가장 최근인 값을 사용한다. 후보가 없으면 null이다. 역할 코드는 저장된 두 바이트 순서의 16진수다. `focus_code` 255는 집중 훈련 없음 후보이고, 명칭을 모르는 코드는 명칭만 null이다. `changes`는 날짜가 있는 변경 기록 후보로 64는 집중, 128은 역할 관련으로 보인다. 훈련 강도와 선호 플레이 학습 진행도는 확인하지 못했다.

- 역할 코드 `33f9`는 중앙 수비 위치에서 ‘플레이 포지션’으로 훈련하는 경우다. 추가 집중 코드 4는 ‘일반 재활’이다. 재활 중에 표시된 값으로 선수의 평소 훈련을 추정하지 않는다.

### 선수 상태와 부상, 출전 부담

- `management.injury_history_table_read`와 `management.recovery_table_read`를 먼저 확인한다. 둘은 별개로 읽는다. `players[].management.medical.history[]`는 과거 부상의 유형 번호, 시작일, 일수다. 빈 배열은 이력이 없는 경우이고 null은 읽지 못한 경우다. `last_type_code`는 가장 최근 유형 번호 후보로 과거 부상에서도 남는다.
- `medical.completed_12m`은 종료된 부상이 전년 같은 날부터 저장일 전날까지 걸친 건수와 일수의 합이다. 시작일이 더 이르면 기간 내 일수만 더한다. 진행 중인 부상은 제외한다. `history[].type_name_hint`와 `recovery_hint.type_name_hint`는 대조한 유형 코드에만 한국어 이름이 있다. 미확인 이름은 null이며 원시 코드는 남긴다.
- `medical.recovery_hint`는 현재 회복 목록과 연결된 경우에만 채운다. `stage_hint`는 치료(목록 0)와 재활(목록 1)을 구분한다. `start_hint`, `context_hint`, `severity_hint`는 최근 발생일과 훈련·경기 구분, 정도의 추정값이다. 임대나 합류 예정 선수 등 다른 구단 소속까지 포함할 수 있으므로 구단 집계 시 소속을 확인한다.
- `earliest_hint`와 `latest_hint`는 저장본의 복귀 범위다. `remaining_days_hint`는 기준일과의 차이를 일 단위로 계산한 [최소, 최대] 추정치다. 하한이 지났으면 1일로 두고 상한도 지났으면 null이다. 화면의 예상 기간이나 복귀일과 차이가 날 수 있다. 출전 허가나 재발 확률은 판정하지 않는다.
- `condition_pct`와 `sharpness_pct`는 컨디션과 경기 감각을 화면처럼 정수 백분율로 반올림했다. 원시값은 각각 `condition_raw_hint`와 `sharpness_raw_hint`다. 예전 `condition_candidate`는 경기 감각에, `sharpness_candidate`는 컨디션에 대응한다. 호환성을 위해 두 필드의 값은 그대로 유지한다. `fatigue_raw_hint`는 음수도 있으며 경고 기준은 미확인이다.
- `morale_raw`는 1~20 범위의 사기 값이다. `morale_label`은 화면에서 대조한 18 최상, 19 특출남, 20 완벽함만 표시한다. 사기만으로 출전 시간 만족도나 불만을 판정할 수 없다.
- `club_appearances`의 `played_7d`, `starts_7d` 등은 저장일을 포함한 최근 7·14·28일의 출전 및 선발 횟수다. `last_played`는 28일 안에서 마지막으로 뛴 날짜다. `management.club_matches_28d`가 분석한 경기 수다. 구단 1군 상세 기록에 남은 경기만 세므로 국대·임대·유소년 출전이나 누락된 경기는 포함되지 않는다. 해당 기간에 경기 자료가 없으면 선수별 집계는 null이다.

### 대화 기록의 한계

`management.interaction_candidates[]`는 선수와 상대, 시작·종료 날짜, 원시 코드 후보를 제공한다. 저장일에 이미 끝난 기록도 있다. 비교한 저장본의 뉴스와 대화 자료에서는 보고 대상이 더 큰 선수 명단에도 함께 등장했다. 이름이나 연결 번호가 함께 등장한 사실, 사기, 경기 수, 훈련 칸 수로 불만이나 갈등을 판정하지 않는다.

### 훈련 만족도와 사유 후보

`players[].management.training_satisfaction_hint`는 선수별 관계 목록에서 독립적으로 읽는다. 선수 신원 확인에 사용한 성 인덱스를 기준으로 +37의 목록 버전 1과 +38의 개수를 검사하고 +39부터 12바이트씩 읽는다. 대상 번호가 -1이며 분류가 `00 47`인 행이 정확히 하나여야 한다. 레코드가 잘렸거나 일치하는 행이 없거나 중복되면 null이다.

| 필드 | 해석 |
|---|---|
| `score_raw` | 행의 +8에 저장된 부호 있는 1바이트 원시 점수. −100~100 범위만 허용한다. |
| `grade_hint` | FM20 영문 선수 목록의 점수 순서에 맞춘 한국어 등급 추정. 아래 구간 밖에서는 null이다. |
| `complaint_hint` | 저장 시점의 추정 분류. `current`, `past`, `past_request`, `uncertain` 또는 null이다. |
| `previous_score_raw` | 자동 수집에서 구단, 파일 이름, 선수 UID와 출생 연도가 같은 직전 저장본의 점수. 단독 분석과 직접 선택에서는 null이다. |
| `reason_code_raw`, `reason_hint` | +9의 코드와 사유 추정. 4, 31, 52, 71 이외의 코드는 명칭을 비워 둔다. |
| `state_raw`, `modifier_raw` | +10의 1바이트와 +4의 부호 있는 2바이트 값. 의미를 확정하지 않았다. |

같은 경력의 네 시점에서 FM이 내보낸 한국어·영어 선수 목록과 같은 날짜의 세이브를 대조했다. 1군 114행, U-23 125행, U-18 87행으로 선수 103명의 반복 관측이다. U-23 5행은 종합 등급만 표시되고 관계 기록이 없어 점수 비교에서 제외했다. 선수단 전체 휴가 중이던 별도 저장본은 상태 변화 비교에만 사용했다.

| 원시 점수의 관측 범위 | FM 한국어 | FM 영어 | Companion | 일치한 행 |
|---|---|---|---|---:|
| −38~−34 | 불만 | Unhappy | 불만 | 3 |
| −33~25 | 매우 만족 | Content | 무난 | 264 |
| 27~50 | 만족 | Happy | 만족 | 23 |
| 54~100 | 약간 만족 | Pleased | 매우 만족 | 31 |

관측한 최솟값과 최댓값 사이를 같은 등급으로 추정한다. −34와 −33은 같은 날짜에 서로 다른 선수를 관측했다. 26, 51~53과 −39 이하는 분류를 보류한다. 321행의 일치는 구간을 정한 표본 자체에서 확인한 결과다. 한 경력의 같은 불만 사건에 한정되며 유소년 207행 중 164행은 25에 몰렸다. 훈련 개요는 Happy와 Pleased를 묶어 표시할 수 있어 선수별 목록을 기준으로 삼았다. 스키마 5까지의 캐시를 열 때에도 원시 점수로 등급을 다시 계산한다.

| 코드 | 부상을 제외한 사유 | 상태 0 | 상태 3 | 부상으로 가려진 행 |
|---|---|---:|---:|---:|
| 0 | 사유 칸이 비어 있음 | 0 | 218 | 10 |
| 4 | 골키퍼 기술 전담 코치에 만족 | 2 | 6 | 0 |
| 31 | 과거에 수비 전술 훈련을 더 원했음 · 단일 사례 | 0 | 1 | 0 |
| 52 | 전반적인 팀 훈련 수준이 낮음 | 4 | 6 | 2 |
| 71 | 최근 일정의 훈련 세션에 만족 | 27 | 38 | 7 |

같은 날 점수 0, 코드 71, 보조값 −10이 같은 두 선수는 상태가 0과 3으로 달랐지만 등급과 사유 문구가 같았다. 다섯 저장본에서 연속한 시점의 동일 선수를 연결했을 때 비어 있지 않은 다른 사유로 바뀐 6건은 모두 상태 3에서 0으로 바뀌었다. 사유가 같은데도 상태만 3에서 0으로 바뀐 6건과 0에서 3으로 바뀐 18건도 있었다. 두 시점 사이에 어떤 일이 있었는지는 알 수 없다. 마지막 이틀간 점수가 바뀐 26행은 보조값과 차이가 일치했지만 점수가 그대로인 4행에도 0이 아닌 보조값이 있었다.

코드 52에서 영문 사유가 현재형인 3행과 과거형(Had been unhappy)인 7행이 관측됐다. 한국어는 두 표현이 모두 현재형이다. 상태 0인 같은 날짜에도 −34점은 현재 불만, −33점은 과거 불만이었다. 일주일 뒤 네 명은 모두 무난 등급으로 상태 3이었고 같은 코드가 남았다. 그중 한 명의 세부 사유에는 부상만 표시됐다. 코드 31도 영어에서 과거형(Had thought)으로 확인한 한 사례에 근거한다.

아래 순서로 `complaint_hint`를 정한다. 이전 점수나 상태값, 메일 기록은 분류에 사용하지 않는다.

1. 종합 등급이 불만이면 사유와 관계없이 `current`로 집계한다. 이때도 부상으로 사유가 가려질 수 있다.
2. 코드 52 또는 31에서 등급이 미확인이거나 회복 표를 읽지 못했거나 치료·재활 중이면 `uncertain`으로 둔다.
3. 나머지 코드 52는 `past`, 코드 31은 `past_request`로 추정한다. 저장본에 남아 있는 사유만 표시하며 과거의 모든 불만과 요청을 재구성할 수는 없다.
4. 그 외에는 null이다. 사유가 없거나 해석되지 않은 경우도 포함한다.

이 값은 훈련에 대한 추정치다. 전체 불만 내역을 확인하지 못했으므로 `management.complaints_available`은 false로 유지한다.

앱의 실시간 화면 판독은 별도로 동작한다. 같은 화면에서 훈련 불만 보고 문장과 선수 명단 뒤의 단체 불만 문장이 모두 확인되어야 한다. ‘대부분’에 이어 훈련 수준이 낮다는 문구가 확인되면 단체 사유로 표시한다. 개인 사유는 미확인으로 둔다. 명단에서 동명이인이나 비슷한 이름이 여러 명인 경우 연결을 보류한다. 영문 이름의 일부 글자가 다르면 유일한 후보도 직접 선택해야 한다. 메일 날짜는 사용자가 확인하며, 판독 결과를 세이브 분석 JSON에 병합하지 않는다.

```powershell
$data.management.training.groups.mentoring | Select-Object id, name, @{n='멤버';e={$_.members.name -join ', '}}
$data.players | Where-Object { $_.team_id -eq $data.club_id } | ForEach-Object {
    $state = $_.management
    [pscustomobject]@{
        Name = $_.name
        Role = $state.training.role_hint.label_hint
        Focus = $state.training.focus_hint
        Morale = $state.morale_label
        Condition = $state.condition_pct
        Sharpness = $state.sharpness_pct
        Injury = $state.medical.recovery_hint.type_name_hint
        Stage = $state.medical.recovery_hint.stage_hint
        DaysLost12m = $state.medical.completed_12m.days
        Starts14d = $state.club_appearances.starts_14d
        Earliest = $state.medical.recovery_hint.earliest_hint
        Latest = $state.medical.recovery_hint.latest_hint
    }
}
```

## 경력별 수집 시작일

데이터 폴더의 선택 파일 `history_from.json`은 아래 형식의 UTF-8 JSON이다. `source`는 세이브 파일명, `team_id`는 `history.team_id`, `from`은 포함할 첫 경기 날짜다.

```json
{"source":"Example.fm","team_id":123,"from":"2020-07-01"}
```

파일명과 팀 번호가 모두 맞을 때만 적용하며 이름이 바뀐 전술도 날짜에 따라 포함한다. 설정이 없으면 세이브에 남은 상세 경기 전체를 읽는다. `history.from`과 `history.excluded_before`에 시작일과 제외 건수를 표시한다. 해석에 실패한 `skipped`와 구별한다. 이 설정 자체로 기존 SQLite 이력을 지우지는 않는다. 세이브에서 사라진 경기는 단일 저장본 분석으로 복구할 수 없다.
