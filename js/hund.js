/*
 * 混沌大学 —— 会员改写统一脚本（单条 Loon Response Script）
 *
 * === 本轮（12-30 21:36 HAR + H5 线上 bundle Article-BYRHYpGd.js）新增根因 ===
 * A) 文章阅读付费墙是服务端截断：
 *      /app10/article/detail 返回 truncated:true、trial_read_percent:16、
 *      trial_end_para_idx:33、toc[].locked:true；paras 只下发前 34 段（全文到 para_idx 166）。
 *      H5 文章页直接按 article.truncated 渲染「开通会员，读完全文」区块。
 *      脚本只能把 truncated/trial_read_percent/trial_end_para_idx/toc.locked 改掉，
 *      让客户端不弹付费墙、目录可点；后 ~84% 正文服务端根本没发，代理层无法补出。
 * B) 月刊期次页：
 *      /app10/issue/detail 与 /app10/issue/year 用布尔 unlocked 控制内容；
 *      未解锁期次 !unlocked 时前端直接清空 sections 并显示解锁倒计时卡片。
 * C) 布尔字段之前全部漏改：
 *      FALLBACK_MAP 的目标值都是 number，patchTree 要求 typeof 严格一致，
 *      所以 locked:true、unlocked:false、is_free_4_user:false、truncated:true 一个都改不到。
 *      现在允许 number<->boolean 互转，并保持原字段的布尔类型。
 * D) 路由拼写错误：
 *      抓包里实际接口是 /online/schedule，之前只写了 /online/schedule/list，
 *      SCHEDULE_MAP 从未命中。
 * E) 缓存/压缩偶发失效：
 *      这批 JSON 响应带 ETag（如 W/"b3b4..."）且 Content-Encoding: gzip，
 *      Content-Type 还是 text/html；命中 304 时 body 为空、gzip 未解时脚本跳过，
 *      都会让 App 用回未改写的旧 user_info —— 这是「有时候」提示没开通的主因。
 *      插件侧已改为请求去掉 If-None-Match / If-Modified-Since / Accept-Encoding，
 *      响应统一删 ETag / 禁缓存。
 *
 * === 12-31 09:20 PC 非会员 vs 会员 课程详情精确 diff ===
 * 非会员 PC 课程详情（course.hundun.cn/get_course_detail）关键差异：
 * - course_meta.allow_play: 非会员 3（可试看）/ 会员 1（完整播放），
 *   PC 前端判定 hasPlaybackAccess = [1,2].includes(Number(allow_play))，这是第一道门。
 * - course_meta.allow_download: 0->1；is_studying: 0->1；allow_play_title: "可试看"->""；price: "128元"->""。
 * - free_trial_info: 非会员是对象（提示试看/去开通），会员是 null。
 * - play_limit: 非会员有（试看结束等），会员响应里没有这个键，需删除。
 * - playback_button.btn_name / btn_content_type / buy_item 在会员态为空对象/空串。
 * 脚本已按会员基线清洗这些字段；oss_video_url 不返回权限字段，只能等非会员实测服务端是否放行。
 *
 * === 12-31 09:15 PC 网页端抓包补充 ===
 * PC 端（www.hundun.cn / aiyuan.hundun.cn 静态站）播放走的是同一套 course.hundun.cn 接口：
 *   get_course_detail?course_id=   -> course_detail.course_meta:
 *        allow_play / allow_download / is_buy / is_free / state_control / free_trial_info
 *   course/get_course_directory    -> data.directory[].free_trial（1=可免费看，0=锁）
 *   oss_video_url?video_id=        -> video_info.playauth（阿里云 VOD 播放凭证，服务端签发）
 *       注意：playauth 里带 STS 临时密钥与 ExpireTime，由服务端按账号权益签发；
 *       若到期后该接口直接拒绝非会员，客户端改字段也无解，需到期后实测。
 * 之前 get_course_detail 落在 FALLBACK 会被顺带改 is_buy/is_free，现在改用专用表；
 * 新增 PC_DIRECTORY_MAP 把所有章节 free_trial 置 1。
 * tobcms/tob/static/www/aiyuan 均无会员门控字段，不需要改。
 *
 * === 12-30 22:13 方案 B：文章音频注入 ===
 * 非会员 article/detail 不下发 audio，但音频本体是公开静态文件：
 *   https://ossweb.hundun.cn/home-v10-audio/{YYYY-MM-DD}/{article_id}_g8_{voice}.mp3
 * 会员响应里的 4 个音色：longnan_v3.1 / xuyanchu_v3.1 / yezhiqing_v3.1 / longke_v3.1；
 * 128kbps CBR，duration_sec = 文件字节数 / 16000（两份样本 4 音色全部精确吻合）。
 * 日期目录与封面 URL 的日期相差 -3~+7 天内（样本 0 天与 +2 天），脚本在响应阶段用
 * $httpClient.head 并发探测候选日期，命中后补齐 audio 对象，并用 $persistentStore 缓存。
 * 这样非会员的 H5/原生文章页也能显示「听全文」，可完整收听 40~60 分钟全文音频。
 * 探测失败不影响原响应：最多等待 8s，超时原样返回已 patch 的 JSON。
 *
 * === 12-30 22:02 体验会员 vs 21:47 非会员 全接口 diff ===
 * 所有业务接口逐字段对比后，真正随会员身份变化的只有：
 *   - get_user_info: dhy_left_days / dhy_expire_time_display / tag（is_dhy_user、sku_list、
 *       dhy_expire_time 体验会员也仍是 0/[]/0，说明服务端按账号判权，客户端字段只管 UI）
 *   - dhy/index: dhy_expire_desc（脚本已改）
 *   - online/schedule/list: 课包 has_right 0->1；qrcode/qrtext 清空（不再显示扫码兑换）；
 *       has_bought 始终 0，state_control/free_trial 不变，课程项无任何字段变化
 *   - article/detail: 服务端下发全部 paras + audio，去掉 trial_read_percent/trial_end_para_idx
 *      （正文与音频只在服务端，脚本改不了；UI 标志已由 ARTICLE_MAP 处理）
 *   - issue/detail: question_book.state intro->empty（不伪造，避免点生成被服务端拒绝）
 *   - broadcast/home/*、activity/thematics、reddot、get_config、sale/detail、get_up_config_info
 *      均无会员相关字段；schedule 的 entry.img_url 只是运营横幅轮换，不处理。
 * 脚本现已覆盖的：has_right 全 1 + qrcode/qrtext 清空，比体验会员覆盖的课包还多
 * （体验会员 cxxy/swop/部分 yxs 仍为 0）。
 *
 * === 12-30 22:02 体验会员 HAR 校准 ===
 * 体验会员态（服务端真实权益）对比出的字段规律：
 * - user_info: is_dhy_user 仍为 0、sku_list 仍为 []、dhy_expire_time 仍为 0，
 *       只有 dhy_left_days=3 / dhy_expire_time_display / tag 变化 => 全文权益是账号级，
 *       改客户端字段只能影响 UI 门控，不会让服务端下发更多正文。
 * - schedule/list: boutique.has_right 由 0 变 1（yxs/dhy/cxxy 课包），
 *       swop 课包仍为 0；has_bought 即使会员也始终为 0；state_control 恒为 6，
 *       free_trial 0/1 原样不变。
 *       => 只改 has_right；已撤回 has_bought 改写（购买记录，非会员权益），
 *          state_control / free_trial 保持原值不碰。
 * - article/detail: 会员态 truncated:false、toc 全 unlocked、无 trial_read_percent/
 *       trial_end_para_idx，并多出 audio（OSS 静态 mp3，公开无签名）。
 *       ARTICLE_MAP 已覆盖这些 UI 字段；正文本身缺失是服务端没下发，无法补。
 * - issue/detail: 会员态 question_book.state 由 intro 变 empty，其余 unlocked 已覆盖。
 *
 * === 12-30 21:47 第二份 HAR 复查 ===
 * 1) 确认文章为纯服务端截断，无客户端旁路：
 *      21:47 抓的《置身事内》 article/detail 只有 35 段（para_idx 0..34），
 *      trial_read_percent:21、truncated:true，toc 最后一项在 para_idx 168；
 *      H5 全文渲染只认 article.detail；audio 也放在同一响应 data.audio 里，
 *      非会员响应中连 audio 字段都不存在（只有 has_audio:true）。
 *      线上 bundle 里另一个能返回全文的接口是 /app10/preview/article?article_id=&pt=&view=full，
 *      但实测无 CMS 预览令牌直接返回 -1500「没有该权限访问」。
 *      => 代理层拿不到第 35 段以后的正文/音频，只能去掉付费墙 UI。
 * 2) 新增接口 /online/schedule/list（课程包+课程）：course_list[].sku_mode 出现新值 "swop"，
 *      SKU_MODES 已补 "swop"。
 * 3) /app10/article/detail 走 ARTICLE_MAP；/online/schedule_column_modules、dhy/index_config、
 *      article/marks、progress、note_list 均无会员门控字段，无需专门处理。
 * 4) 仍未抓到原生播放器点播鉴权接口：抓包只有 schedule 列表、预览雪碧图和 dhy 页，
 *      没有播放/课程详情请求。state_control=6、free_trial 经体验会员验证不是会员开关，
 *      未改。
 *
 * === 早前（19:00 批次）依据与结论 ===
 * 依据：ProxyPin 18:17 / 18:33 / 18:57 / 19:00 四份 HAR
 *       + H5 前端 bundle（yxs-pic.oss-cn-beijing.aliyuncs.com）
 *         /dhy/index.3d3d7d22.js              会员购买页
 *         /online_college/index.9bfab3ca.js   课程 tab
 *         /online_college/course_detail.c3182c1b.js  课程详情页
 *
 * === 本轮（19:46）从前端源码里挖到的新根因 ===
 * 1) 课程详情页底部「开通会员 学700+好课」横条的显示条件：
 *      showBottomBtn = computed(() => packageInfo.boutique.is_dhy !== 1 && !isMiniProgram())
 *    即由 course.hundun.cn/boutique/get_package_detail 返回的 boutique.is_dhy 决定，
 *    不是用户信息接口。该接口在现有抓包里没出现（点进详情页才请求），
 *    之前脚本的兜底表也不含 is_dhy —— 所以 has_right 已改成 1、视频能看，横条还在。
 * 2) 课程对象里每门课都带 sku_mode（抓包里是 "yxs" 与 "cxxy"），
 *    跳转链 yanxishe://course/replay?...&sku_mode=yxs 把这个 mode 传给原生播放器。
 *    原生层很可能用「课程 sku_mode 是否出现在 user_info.sku_list 里」来判会员，
 *    而上一版只补了 {sku_mode:"dhy"}，因此播放时仍提示「开通会员继续观看」。
 *    前端 bundle 明确检查的模式：dhy / wlxy / ofsxy（sendSa 埋点用 is_dhy/is_wlxy/is_ofsxy），
 *    抓包里课程实际使用的模式：yxs / cxxy。这里全部补齐。
 * 3) H5 判会员只看：isSkuMode(userInfo.sku_list, "dhy")，即 list.filter(x => x.sku_mode === "dhy").length > 0。
 *
 * === 本轮修掉的暗坑 ===
 * - join_time / dhy_join_time / ss_*_join_time 之前被设成 2099（未来），
 *   「入会时间晚于当前时间」逻辑倒置；改成过去时间，与 2099 到期时间构成有效区间。
 * - super_expire_time_display / online_expire_time_display 原本是空串（其它产品档位的到期文案），
 *   first_join_dhy_msg / renew_join_dhy_msg 原本也是空串；上一版把它们填满，
 *   前端常用 if(str) 控制横幅显隐，可能冒出多余 UI。现在一律保持原样。
 * - special_user_type 前端只判断 2 == special_user_type，改成 1 是无效改动，已移除。
 * - 神策埋点 sensor.hundun.cn/sa.gif 上报 is_dhy/is_wlxy/is_ofsxy，
 *   这三个值由 sku_list 计算而来；补齐 sku_list 后埋点画像也会同步变正确。
 *   埋点响应只有 1x1 GIF / 12 字节 ACK，不返回任何配置，无需拦截、也不应拦截。
 * - api/auth/me 有一次返回 401，只改 body 不改状态码前端仍会判未登录，这里一并改成 200。
 * - OPTIONS 预检（HAR 里 11 条）现在静默放行，不再刷日志。
 *
 * 三层策略：1) 已知接口完整字段表  2) 课程列表权限表  3) 未知接口高置信度白名单兜底
 * 安全约束：除 sku_list 补充元素外，只改响应里已存在、类型一致的标量键；
 *           不碰时间戳枚举 / URL / 商品数据；异常一律打日志再原样放行。
 *
 * 诊断：改写成功的响应带 X-Hund-Patched: 1、X-Hund-Sku: dhy,yxs,...、Cache-Control: no-store；
 *       Loon 日志打印命中的字段名。抓包或日志看到这些即可确认脚本确实执行过。
 *
 * 硬边界：正课播放地址是服务端签发的整片 VOD URL（auth_key 覆盖完整 244MB mp4，
 *        CDN 对任意 Range 都返回 206），试看截断发生在客户端。改客户端 JSON 能改 UI
 *        与客户端门控；若播放页另走服务端二次鉴权，脚本层面到此为止。
 */

const FAR_DATE = "2099-12-31";
const FAR_DATETIME = "2099-12-31 23:59:59";
const FAR_ISO = "2099-12-31T23:59:59.000Z";
const FAR_TS = 4102416000;
const FAR_DAYS = 9999;

/* 入会时间必须是过去：与 2099 到期时间构成「已生效且未过期」的合法区间 */
const PAST_TS = 1704067200;                 // 2024-01-01 00:00:00 UTC
const PAST_DATETIME = "2024-01-01 08:00:00";
const PAST_DATE = "2024/01/01";

/* 会员 SKU 模式：dhy/wlxy/ofsxy 来自前端 bundle，yxs/cxxy 来自抓包里的课程 sku_mode */
const SKU_MODES = ["dhy", "yxs", "cxxy", "wlxy", "ofsxy", "swop"];
const PATCH_SKU_LIST = true;

/* hundun-agent 的 api/auth/me 有 401，改 body 的同时把状态码改成 200 */
const FIX_AUTH_STATUS = true;

/* 仍看不了正课时再试：会动 state_control / free_trial 这类枚举，可能破坏已通的拖动 */
const AGGRESSIVE = false;

/* 方案 B：文章音频注入（OSS 公开 mp3；Loon 用 $httpClient.head 探测日期目录） */
const AUDIO_PATCH = true;
const AUDIO_PREFIX = "https://ossweb.hundun.cn/home-v10-audio/";
const AUDIO_VOICES = [
  { voice: "longnan_v3.1", label: "龙楠 · 男" },
  { voice: "xuyanchu_v3.1", label: "许言初 · 女" },
  { voice: "yezhiqing_v3.1", label: "叶知晴 · 女" },
  { voice: "longke_v3.1", label: "小馄饨" }
];
const AUDIO_DAY_BEFORE = 3;
const AUDIO_DAY_AFTER = 7;
const AUDIO_BYTES_PER_SEC = 16000;
const AUDIO_CACHE_PREFIX = "hund_audio_v1_";
const AUDIO_MISS_TTL = 6 * 3600 * 1000;
const AUDIO_FOUND_TTL = 30 * 24 * 3600 * 1000;
const AUDIO_WAIT_MS = 8000;

/* 方案 C：本地 ASR 服务（hund_asr/server.py）。手机填电脑局域网 IP；留空关闭 */
const ASR_BASE = "http://192.168.31.57:8787";
const ASR_WAIT_MS = 4000;
/* 电脑端服务没开 / 不可达时熔断 10 分钟，避免每篇文章都白等 4 秒 */
const ASR_DOWN_KEY = "hund_asr_down_v1";
const ASR_DOWN_TTL = 10 * 60 * 1000;

function log(msg) {
  console.log("[hund] " + msg);
}

function isObj(o) {
  return o !== null && typeof o === "object" && !Array.isArray(o);
}

/* ---------- 字段表：键 -> 目标值 ---------- */

const USER_MAP = {
  // 身份开关
  is_sxy19_user: 1, purchased_yxs: 1, purchased_yxs_tgroup: 1,
  purchased_sxy19: 1, purchased_wlxy: 1, is_yxs_old_vip: 1,
  is_buy_sxy: 1, is_dhy_user: 1, is_cxy18_user: 1,
  // 到期日期
  sxy19_expire_date: FAR_DATE, sxy_expire_date: FAR_DATE, yxs_expire_date: FAR_DATE,
  // 服务端时间串：到期取未来，入会取过去
  ss_sxy_expire_time: FAR_DATETIME, ss_sxy19_expire_time: FAR_DATETIME,
  ss_yxs_expire_time: FAR_DATETIME, ss_cxy18_expire_time: FAR_DATETIME,
  ss_sxy_join_time: PAST_DATETIME, ss_yxs_join_time: PAST_DATETIME,
  ss_cxy18_join_time: PAST_DATETIME,
  cxy18_join_time: PAST_DATE,
  // 时间戳
  dhy_expire_time: FAR_TS, expire_time: FAR_TS,
  dhy_join_time: PAST_TS, join_time: PAST_TS,
  dhy_left_days: FAR_DAYS,
  // UI 文案（只改 HAR 里原本就有内容的字段）
  yxs_tip_wording: "已加入混沌研习社",
  yxs_tip_button: "查看会员权益",
  enroll_wording: "学籍有效",
  expire_time_display: "会员有效至 " + FAR_DATE,
  dhy_expire_time_display: "在线会员有效至 " + FAR_DATE
};

const DHY_MAP = {
  dhy_expire_desc: "在线会员有效至 " + FAR_DATE
  // special_user_type 前端只在 ==2 时显示地址图标，改它没有任何收益，保持原值 0
};

const UPCONFIG_MAP = {
  normal_member_days: FAR_DAYS
  // can_upgrade 保持 false：改成 true 会冒出「升级」按钮
};

const SALE_MAP = {
  new_user_dhy_days: FAR_DAYS,
  course_right_days: FAR_DAYS
  // first_join_dhy_msg / renew_join_dhy_msg 原本是空串，保持原样避免多出弹窗
};

/* membership/refresh：会员对象，改全字段 */
const AGENT_MEMBERSHIP_MAP = {
  isMember: true,
  canUseSkill: true,
  statusCode: "MEMBER",
  statusDesc: "会员有效至 " + FAR_DATE,
  memberCheckDesc: "会员有效",
  memberCheckTitle: "会员有效",
  expiresAt: FAR_ISO,
  remainingDays: FAR_DAYS,
  tier: "member",
  authenticated: true,
  courseLearningReady: true
};

/* auth/me 与 auth/app：user.expiresAt 是登录会话到期时间，不是会员到期，
   绝不能递归改成 2099，否则会话校验逻辑会被带偏。这里只改登录态。 */
const AGENT_AUTH_MAP = {
  authenticated: true,
  courseLearningReady: true
};

const SCHEDULE_MAP = {
  has_right: 1,
  is_free_4_user: true,
  /* 会员态课包 qrcode/qrtext 为空串，不再给「扫码兑换该课包」入口 */
  qrcode: "",
  qrtext: "",
  /* PC 端 online/schedule 列表项也带 allow_play=3，不补这个路由守卫仍拦（[1,2].includes(allow_play)） */
  allow_play: 1,
  allow_download: 1,
  allow_play_title: ""
};
if (AGGRESSIVE) {
  SCHEDULE_MAP.state_control = 1;
  SCHEDULE_MAP.free_trial = 0;
}

/* 文章详情：服务端已经截断正文（截断标志 + 试读百分比 + 目录锁定位）。
   这里只能拆掉客户端付费墙与目录锁，不能变出没下发的段落。 */
const ARTICLE_MAP = {
  truncated: false,
  trial_read_percent: 100,
  trial_end_para_idx: 99999,
  locked: false
};

/* 月刊期次：未解锁期次前端会清空 sections 并显示解锁倒计时卡片 */
const ISSUE_MAP = {
  unlocked: true
};

/* PC 网页端课程详情 / 目录（按会员态基线；is_buy/is_free 会员也仍是 0/false，不硬改） */
const PC_COURSE_DETAIL_MAP = {
  allow_play: 1,
  allow_download: 1,
  is_studying: 1,
  allow_play_title: "",
  price: ""
};
const PC_DIRECTORY_MAP = {
  free_trial: 1
};

/* 课程包详情：底部「开通会员 学700+好课」横条由 boutique.is_dhy 控制 */
const PACKAGE_MAP = {
  is_dhy: true,
  has_right: true,
  is_free_4_user: true,
  locked: false,
  qrcode: "",
  qrtext: ""
};

/* 兜底表：语义绝对明确的标量字段；不含时间戳、文案、枚举、URL */
const FALLBACK_MAP = {
  // 课程详情页「开通会员 学700+好课」横条由 boutique.is_dhy 控制
  is_dhy: 1, is_dhy_user: 1, is_yxs: 1, is_wlxy: 1, is_ofsxy: 1,
  has_right: 1, has_permission: 1, has_auth: 1, has_bought: 1,
  can_play: 1, can_watch: 1, can_view: 1, can_study: 1, can_learn: 1,
  allow_play: 1, is_playable: 1,
  is_buy: 1, is_purchased: 1, is_paid: 1, is_authorized: 1,
  is_vip: 1, is_member: 1,
  need_buy: 0, need_pay: 0, need_vip: 0,
  is_locked: 0, locked: 0, is_trial: 0,
  /* 布尔型权限字段：patchTree 已支持 number<->boolean 互转 */
  unlocked: true, truncated: false, is_free: true, is_free_4_user: true,
  has_access: true, can_access: true,
  dhy_left_days: FAR_DAYS, normal_member_days: FAR_DAYS,
  course_right_days: FAR_DAYS, new_user_dhy_days: FAR_DAYS,
  remaining_days: FAR_DAYS, left_days: FAR_DAYS, vip_left_days: FAR_DAYS
};

/* 精确文案替换：只整串命中才改，避免误伤商品标题 / 分享文案 / 购买记录 */
const TEXT_MAP = {
  "尚未开通在线会员": "在线会员有效至 " + FAR_DATE,
  "开通会员，畅学500+好课": "在线会员有效至 " + FAR_DATE,
  "开通会员,畅学500+好课": "在线会员有效至 " + FAR_DATE,
  "欢迎加入混沌": "在线会员有效至 " + FAR_DATE,
  "尚未加入\n混沌研习社": "已加入混沌研习社",
  "点击入社": "查看会员权益",
  "开通学籍": "学籍有效",
  "当前账号无会员权限": "会员有效",
  "当前账号无会员权限，暂不可使用 Skill": "会员有效",
  "非会员": "会员",
  "未开通": "已开通"
};

/* ---------- 递归改写 ---------- */
function patchTree(node, mapping, stat, depth) {
  if (depth > 12 || node === null) return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) patchTree(node[i], mapping, stat, depth + 1);
    return;
  }
  if (typeof node !== "object") return;
  Object.keys(node).forEach(function (k) {
    const cur = node[k];
    const container = cur !== null && typeof cur === "object";
    if (!container && Object.prototype.hasOwnProperty.call(mapping, k)) {
      const target = mapping[k];
      // null 允许被替换成标量（agent 的 remainingDays 是 null）
      // number<->boolean 视为同类型：locked:true 这类布尔门控之前被 typeof 判断整批放过
      let val;
      if (cur === null) {
        if (typeof target === "object") val = undefined;
        else val = target;
      } else if (typeof cur === typeof target) {
        val = target;
      } else if (typeof cur === "boolean" && typeof target === "number") {
        val = target !== 0;
      } else if (typeof cur === "number" && typeof target === "boolean") {
        val = target ? 1 : 0;
      }
      if (val !== undefined && cur !== val) {
        node[k] = val;
        stat.n++;
        if (stat.keys.indexOf(k) === -1) stat.keys.push(k);
      }
    } else if (!container && typeof cur === "string" &&
               Object.prototype.hasOwnProperty.call(TEXT_MAP, cur)) {
      const txt = TEXT_MAP[cur];
      if (cur !== txt) {
        node[k] = txt;
        stat.n++;
        if (stat.keys.indexOf("文案:" + cur) === -1) stat.keys.push("文案:" + cur);
      }
    }
    if (container) patchTree(cur, mapping, stat, depth + 1);
  });
}

/* ---------- 给任何已存在的 sku_list 补齐全部模式 ---------- */
function ensureSkuModes(node, stat, depth) {
  if (depth > 10 || node === null) return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) ensureSkuModes(node[i], stat, depth + 1);
    return;
  }
  if (!isObj(node)) return;
  if (node.sku_list === null) node.sku_list = [];
  if (Array.isArray(node.sku_list)) {
    const present = {};
    node.sku_list.forEach(function (x) {
      if (isObj(x) && typeof x.sku_mode === "string") present[x.sku_mode] = true;
    });
    const added = [];
    SKU_MODES.forEach(function (m) {
      if (!present[m]) {
        node.sku_list.push({ sku_mode: m });
        added.push(m);
        stat.n++;
      }
    });
    if (added.length) {
      const tag = "sku_list+[" + added.join(",") + "]";
      if (stat.keys.indexOf(tag) === -1) stat.keys.push(tag);
    }
  }
  Object.keys(node).forEach(function (k) {
    const v = node[k];
    if (v !== null && typeof v === "object") ensureSkuModes(v, stat, depth + 1);
  });
}

function parseUrl(u) {
  const m = String(u || "").match(/^https?:\/\/([^/?#]+)(\/[^?#]*)?/i);
  return { host: m ? m[1].toLowerCase() : "", path: m ? (m[2] || "/") : "" };
}

function cleanHeaders(original) {
  const h = {};
  const drop = ["content-encoding", "content-length", "etag", "transfer-encoding", "cache-control"];
  Object.keys(original || {}).forEach(function (k) {
    if (drop.indexOf(k.toLowerCase()) === -1) h[k] = original[k];
  });
  // Loon 在 body 改动后会自动重算 Content-Length / Content-Encoding；这里显式清掉更稳妥
  h["Cache-Control"] = "no-store, no-cache, must-revalidate";
  h["Pragma"] = "no-cache";
  h["X-Hund-Patched"] = "1";
  h["X-Hund-Sku"] = SKU_MODES.join(",");
  return h;
}

function pickMapping(key) {
  switch (key) {
    case "user.hundun.cn/get_user_info":
      return [USER_MAP, "用户信息"];
    case "user.hundun.cn/dhy/index":
      return [DHY_MAP, "会员购买页"];
    case "capi.hundun.cn/dhy/get_up_config_info":
      return [UPCONFIG_MAP, "升级配置"];
    case "user.hundun.cn/activity/sale/detail":
      return [SALE_MAP, "活动详情"];
    case "course.hundun.cn/online/schedule":
    case "course.hundun.cn/online/schedule/list":
      return [SCHEDULE_MAP, "课程列表权限"];
    case "course.hundun.cn/boutique/get_package_detail":
    case "course.hundun.cn/boutique/get_package_brief":
      return [PACKAGE_MAP, "课程包权限"];
    case "course.hundun.cn/get_course_detail":
      return [PC_COURSE_DETAIL_MAP, "PC课程详情"];
    case "course.hundun.cn/course/get_course_directory":
      return [PC_DIRECTORY_MAP, "PC课程目录"];
    case "capi.hundun.cn/app10/article/detail":
      return [ARTICLE_MAP, "文章试读解锁"];
    case "capi.hundun.cn/app10/issue/detail":
    case "capi.hundun.cn/app10/issue/year":
      return [ISSUE_MAP, "月刊期次解锁"];
    default:
      if (key === "tools.hundun.cn/h5Bin/hundun-agent/api/auth/membership/refresh") {
        return [AGENT_MEMBERSHIP_MAP, "AI助手会员"];
      }
      if (key.indexOf("tools.hundun.cn/h5Bin/hundun-agent/api/auth/") === 0) {
        return [AGENT_AUTH_MAP, "AI助手登录态"];
      }
      return [FALLBACK_MAP, "通用兜底"];
  }
}

/* ---------- 方案 B：文章音频 OSS 探测 ---------- */
function headerOf(h, name) {
  if (!h) return "";
  const lower = String(name).toLowerCase();
  for (const k in h) {
    if (String(k).toLowerCase() === lower) return h[k];
  }
  return "";
}

function audioCacheGet(id) {
  try {
    const s = $persistentStore.read(AUDIO_CACHE_PREFIX + id);
    if (!s) return null;
    const o = JSON.parse(s);
    if (!o || typeof o !== "object") return null;
    if (o.miss) return (Date.now() - (o.ts || 0) < AUDIO_MISS_TTL) ? { miss: true } : null;
    if (o.audio && o.audio.voices && o.audio.voices.length &&
        Date.now() - (o.ts || 0) < AUDIO_FOUND_TTL) return o.audio;
    return null;
  } catch (e) {
    return null;
  }
}

function audioCacheSet(id, audio) {
  try {
    $persistentStore.write(JSON.stringify({ ts: Date.now(), audio: audio }), AUDIO_CACHE_PREFIX + id);
  } catch (e) {}
}

function audioCacheMiss(id) {
  try {
    $persistentStore.write(JSON.stringify({ ts: Date.now(), miss: true }), AUDIO_CACHE_PREFIX + id);
  } catch (e) {}
}

function coverDateParts(data) {
  const url = (data && data.cover && data.cover.url) || "";
  let m = /home-v10-article\/(\d{4})(\d{2})(\d{2})\//.exec(url);
  if (!m) m = /home-v10-article\/(\d{4})-(\d{2})-(\d{2})\//.exec(url);
  if (!m) return null;
  return { y: parseInt(m[1], 10), m: parseInt(m[2], 10), d: parseInt(m[3], 10) };
}

function shiftDay(p, delta) {
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d) + delta * 86400000);
  const mm = dt.getUTCMonth() + 1;
  const dd = dt.getUTCDate();
  return dt.getUTCFullYear() + "-" + (mm < 10 ? "0" : "") + mm + "-" + (dd < 10 ? "0" : "") + dd;
}

function probeAudioHead(url, cb) {
  try {
    $httpClient.head({
      url: url,
      timeout: 3500,
      headers: { "User-Agent": "Mozilla/5.0" },
      node: "DIRECT"
    }, function (err, resp) {
      cb(!err && resp && resp.status === 200 ? resp : null);
    });
  } catch (e) {
    cb(null);
  }
}

function resolveAudio(data, done) {
  let finished = false;
  const finish = function (audio) {
    if (finished) return;
    finished = true;
    done(audio);
  };
  // 兜底：探测超时不影响原响应
  setTimeout(function () { finish(null); }, AUDIO_WAIT_MS);

  const id = String(data.article_id || "");
  const cp = coverDateParts(data);
  if (!id || !cp) {
    log("音频探测跳过：缺少 article_id 或封面日期");
    finish(null);
    return;
  }

  const candidates = [];
  for (let d = -AUDIO_DAY_BEFORE; d <= AUDIO_DAY_AFTER; d++) candidates.push(shiftDay(cp, d));

  let resolved = false;
  let pending = candidates.length;

  function loadVoices(day) {
    const results = new Array(AUDIO_VOICES.length);
    let left = AUDIO_VOICES.length;
    AUDIO_VOICES.forEach(function (v, idx) {
      const url = AUDIO_PREFIX + day + "/" + id + "_g8_" + v.voice + ".mp3";
      probeAudioHead(url, function (resp) {
        if (finished) return;
        if (resp) {
          const size = parseInt(String(headerOf(resp.headers, "content-length")).replace(/,/g, ""), 10) || 0;
          results[idx] = {
            voice: v.voice,
            label: v.label,
            url: url,
            duration_sec: size > 0 ? Math.round(size / AUDIO_BYTES_PER_SEC) : 0
          };
        }
        if (--left === 0) {
          const voices = results.filter(Boolean);
          if (!voices.length) {
            audioCacheMiss(id);
            finish(null);
            return;
          }
          const main = voices[0];
          const audio = { url: main.url, duration_sec: main.duration_sec, voices: voices };
          audioCacheSet(id, audio);
          log("音频命中 " + day + " / " + id + " 共 " + voices.length + " 个音色 / " + main.duration_sec + "s");
          finish(audio);
        }
      });
    });
  }

  candidates.forEach(function (day) {
    const testUrl = AUDIO_PREFIX + day + "/" + id + "_g8_" + AUDIO_VOICES[0].voice + ".mp3";
    probeAudioHead(testUrl, function (resp) {
      if (finished || resolved) return;
      if (resp) {
        resolved = true;
        loadVoices(day);
      } else if (--pending === 0) {
        audioCacheMiss(id);
        log("音频探测未命中（窗口 " + candidates.length + " 天） " + id);
        finish(null);
      }
    });
  });
}

/* PC 课程详情：会员态 free_trial_info=null、无 play_limit 键、购买按钮字段清空 */
function cleanPcCourseDetail(obj, stat) {
  const cd = obj && obj.course_detail;
  if (!isObj(cd)) return;
  if (cd.free_trial_info !== null && cd.free_trial_info !== undefined) {
    cd.free_trial_info = null;
    stat.n++; stat.keys.push("free_trial_info=null");
  }
  if (Object.prototype.hasOwnProperty.call(cd, "play_limit")) {
    delete cd.play_limit;
    stat.n++; stat.keys.push("del:play_limit");
  }
  const btn = cd.playback_button;
  if (isObj(btn)) {
    ["btn_name", "btn_content_type", "btn_content_no"].forEach(function (k) {
      if (typeof btn[k] === "string" && btn[k] !== "") {
        btn[k] = "";
        stat.n++; stat.keys.push("playback_button." + k);
      }
    });
    if (isObj(btn.buy_item) && Object.keys(btn.buy_item).length > 0) {
      btn.buy_item = {};
      stat.n++; stat.keys.push("playback_button.buy_item");
    }
  }
}

function appendAsrParas(data, paras) {
  const list = Array.isArray(data.paras) ? data.paras : (data.paras = []);
  let maxIdx = -1;
  list.forEach(function (p) {
    if (isObj(p) && typeof p.para_idx === "number" && p.para_idx > maxIdx) maxIdx = p.para_idx;
  });
  paras.forEach(function (p, i) {
    const idx = maxIdx + 1 + i;
    list.push({
      para_idx: idx,
      paragraph_id: "asr_" + idx,
      t: "p",
      text: isObj(p) ? String(p.text || "") : String(p || "")
    });
  });
}

function asrIsDown() {
  try {
    const raw = $persistentStore.read(ASR_DOWN_KEY);
    if (!raw) return false;
    const until = parseInt(raw, 10) || 0;
    return Date.now() < until;
  } catch (e) {
    return false;
  }
}

function asrMarkDown() {
  try {
    $persistentStore.write(String(Date.now() + ASR_DOWN_TTL), ASR_DOWN_KEY);
  } catch (e) {}
}

function asrClearDown() {
  try {
    if ($persistentStore.read(ASR_DOWN_KEY)) $persistentStore.write("", ASR_DOWN_KEY);
  } catch (e) {}
}

function fetchAsr(id, audioUrl, cb) {
  let done = false;
  function ret(v) { if (done) return; done = true; cb(v); }
  if (asrIsDown()) { ret(null); return; }
  setTimeout(function () { ret(null); }, ASR_WAIT_MS);
  try {
    const u = ASR_BASE.replace(/\/+$/, "") + "/article/" + encodeURIComponent(id) +
              "?audio=" + encodeURIComponent(audioUrl);
    $httpClient.get({ url: u, timeout: ASR_WAIT_MS - 300 }, function (err, resp, body) {
      // 200=已缓存/已转好；202=后台转写中，都算服务在线
      if (err || !resp || (resp.status !== 200 && resp.status !== 202)) {
        log("ASR 服务不可达，10 分钟内跳过（仅注入音频）: " + (err || (resp && resp.status)));
        asrMarkDown();
        ret(null);
        return;
      }
      asrClearDown();
      if (resp.status !== 200) { ret(null); return; }
      try {
        const j = JSON.parse(body);
        ret(j && j.paras && j.paras.length ? j.paras : null);
      } catch (e) { ret(null); }
    });
  } catch (e) { asrMarkDown(); ret(null); }
}

function main() {
  // CORS 预检、204 空响应：静默放行，避免日志噪音
  if ($request && $request.method === "OPTIONS") {
    $done({});
    return;
  }

  const loc = parseUrl($request && $request.url);
  const key = loc.host + loc.path;
  const raw = $response && $response.body;

  if ($response && $response.status === 304) {
    log("命中 304（无 body 可改），检查插件 Rewrite 是否删掉了 If-None-Match: " + key);
    $done({});
    return;
  }

  const isAgentAuth = key.indexOf("tools.hundun.cn/h5Bin/hundun-agent/api/auth/") === 0;
  const fixStatus = FIX_AUTH_STATUS && isAgentAuth && $response && $response.status === 401;

  if (typeof raw !== "string" || raw.length === 0) {
    if (fixStatus) {
      log("修正状态码 401->200 " + key);
      $done({ status: 200, headers: cleanHeaders($response.headers) });
      return;
    }
    $done({});
    return;
  }
  const c0 = raw.charCodeAt(0);
  if (c0 === 0x1f && raw.charCodeAt(1) === 0x8b) {
    log("跳过：body 仍是 gzip 二进制 " + key);
    $done({});
    return;
  }
  if (c0 !== 0x7b && c0 !== 0x5b) {
    log("跳过：非 JSON 内容 " + key);
    $done({});
    return;
  }

  let obj;
  try {
    obj = JSON.parse(raw);
  } catch (e) {
    log("JSON.parse 失败: " + e + " / 开头=" + raw.slice(0, 60));
    $done({});
    return;
  }

  // CORS 预检空壳 {"error_no":0,"error_msg":""}
  if (isObj(obj) && obj.error_no === 0 && typeof obj.error_msg === "string" &&
      !obj.data && Object.keys(obj).length === 2) {
    $done({});
    return;
  }

  const picked = pickMapping(key);
  const stat = { n: 0, keys: [] };
  try {
    patchTree(obj, picked[0], stat, 0);
    if (PATCH_SKU_LIST) ensureSkuModes(obj, stat, 0);
    if (key === "course.hundun.cn/get_course_detail") cleanPcCourseDetail(obj, stat);
  } catch (e) {
    log("改写异常，原样放行: " + e + " / " + key);
    $done({});
    return;
  }

  let responded = false;
  function finish(audio, source) {
    if (responded) return;
    responded = true;
    if (audio && isObj(obj) && isObj(obj.data)) {
      obj.data.audio = audio;
      stat.n++;
      stat.keys.push("audio(" + source + ")");
    }
    if (stat.n === 0 && !fixStatus) {
      log("无需改写 [" + picked[1] + "] " + key);
      $done({});
      return;
    }
    log("改写完成 [" + picked[1] + "] " + key + " 共 " + stat.n + " 处 / " + stat.keys.join(",") +
        (fixStatus ? " / 401->200" : ""));
    const out = { body: JSON.stringify(obj), headers: cleanHeaders($response.headers) };
    if (fixStatus) out.status = 200;
    $done(out);
  }

  // 方案 B：非会员文章响应不含 audio，但能从公开 OSS 探测到全文音频地址
  if (AUDIO_PATCH && key === "capi.hundun.cn/app10/article/detail" &&
      isObj(obj) && isObj(obj.data) && obj.data.article_id &&
      !obj.data.audio && obj.data.has_audio !== false) {
    function attachAudio(audio, source) {
      if (!audio || !audio.url || !ASR_BASE) { finish(audio, source); return; }
      fetchAsr(String(obj.data.article_id), audio.url, function (paras) {
        if (paras && paras.length) {
          appendAsrParas(obj.data, paras);
          stat.n += paras.length;
          stat.keys.push("asr+" + paras.length);
        }
        finish(audio, source);
      });
    }
    const cached = audioCacheGet(String(obj.data.article_id));
    if (cached) {
      if (cached.miss) {
        log("音频探测跳过：近期未命中缓存 " + obj.data.article_id);
        finish(null, "");
      } else {
        attachAudio(cached, "缓存");
      }
      return;
    }
    try {
      resolveAudio(obj.data, function (audio) {
        attachAudio(audio, "OSS探测");
      });
    } catch (e) {
      log("音频探测异常，跳过: " + e);
      finish(null, "");
    }
    return;
  }

  finish(null, "");
}

try {
  main();
} catch (e) {
  log("主流程异常，原样放行: " + e);
  $done({});
}
