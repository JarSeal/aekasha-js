import type { FontCharsetPreset, FontDynamicScript } from './FontSchema';

// The characters of a font's charset presets (p391 D2) and of a dynamic font's scripts (p395 D1).
// Import-free: the asset pipeline's font encoder resolves a font's charset and its dynamic source
// with it, and the text debug tab shows what of each a font has.

/** A run of code points, both ends included */
type CodePointRange = readonly [first: number, last: number];

/** A preset's code points as ranges, in code point order */
const PRESET_RANGES: Record<FontCharsetPreset, readonly CodePointRange[]> = {
  // 0-9, space, + - . , : %
  DIGITS: [
    [0x20, 0x20],
    [0x25, 0x25],
    [0x2b, 0x2e],
    [0x30, 0x3a],
  ],
  // Printable ASCII
  ASCII: [[0x20, 0x7e]],
  // Latin-1 Supplement's printable half (no-break space to ÿ)
  LATIN_1: [[0xa0, 0xff]],
  // Latin Extended-A, whole (Central European, Baltic, Turkish, …)
  LATIN_EXT_A: [[0x100, 0x17f]],
  // Modern Greek: tonos, accented capitals, the alphabet and its accented small letters (the
  // block's unassigned code points left out)
  GREEK: [
    [0x384, 0x38a],
    [0x38c, 0x38c],
    [0x38e, 0x3a1],
    [0x3a3, 0x3ce],
  ],
  // Cyrillic's basic block (Russian, Ukrainian, Belarusian, Serbian, Macedonian, Bulgarian) and
  // Ukrainian Ґ ґ
  CYRILLIC: [
    [0x400, 0x45f],
    [0x490, 0x491],
  ],
  // General Punctuation's common ones: hyphen, en and em dash, the quotes, daggers, bullet,
  // ellipsis, per mille, primes and single guillemets
  PUNCTUATION: [
    [0x2010, 0x2010],
    [0x2013, 0x2014],
    [0x2018, 0x201a],
    [0x201c, 0x201e],
    [0x2020, 0x2022],
    [0x2026, 0x2026],
    [0x2030, 0x2030],
    [0x2032, 0x2033],
    [0x2039, 0x203a],
  ],
};

/** Every code point of the ranges, in their order */
const listRanges = (ranges: readonly CodePointRange[]) => {
  const codePoints: number[] = [];
  for (const [first, last] of ranges) {
    for (let codePoint = first; codePoint <= last; codePoint++) codePoints.push(codePoint);
  }
  return codePoints;
};

/**
 * A charset preset's code points, ascending.
 * @internal
 */
export const getFontCharsetPresetCodePoints = (preset: FontCharsetPreset): number[] =>
  listRanges(PRESET_RANGES[preset]);

// p395 D1
/**
 * A dynamic font script's Unicode blocks: whole blocks, not a preset's chosen
 * characters, since the font decides what it has (an unassigned code point or one it lacks
 * isn't in the source). No combining marks: the layout places no mark on its base.
 */
const SCRIPT_RANGES: Record<FontDynamicBlockScript, readonly CodePointRange[]> = {
  LATIN: [
    // Basic Latin, Latin-1 Supplement (Å, Ä, Ö), Latin Extended-A and -B
    [0x20, 0x7e],
    [0xa0, 0x24f],
    // Latin Extended Additional (Vietnamese)
    [0x1e00, 0x1eff],
    // General Punctuation, Currency Symbols
    [0x2000, 0x206f],
    [0x20a0, 0x20cf],
  ],
  GREEK: [
    [0x370, 0x3ff],
    [0x1f00, 0x1fff],
  ],
  // Cyrillic and its Supplement
  CYRILLIC: [[0x400, 0x52f]],
  // p395 Phase 4: Japanese's kana and its punctuation. CJK Symbols and Punctuation (the ideographic
  // space, 、。「」), Hiragana, Katakana, Katakana Phonetic Extensions (Ainu's small kana), and
  // Halfwidth and Fullwidth Forms (fullwidth ASCII, halfwidth katakana)
  KANA: [
    [0x3000, 0x303f],
    [0x3040, 0x309f],
    [0x30a0, 0x30ff],
    [0x31f0, 0x31ff],
    [0xff00, 0xffef],
  ],
};

/** The scripts that are lists of characters, not blocks */
type FontDynamicListScript = 'JOYO_KANJI' | 'JINMEIYO_KANJI';
/** The scripts that are whole Unicode blocks */
type FontDynamicBlockScript = Exclude<FontDynamicScript, FontDynamicListScript>;

// p395 Phase 4: a block of kanji would give the subset every kanji the font has (IBM Plex Sans JP:
// 12,710, about 3 MB), so the kanji scripts are Japan's official lists, from Unicode's Unihan
// database (18.0, `Unihan_OtherMappings.txt`), in code point order
const SCRIPT_LISTS: Record<FontDynamicListScript, readonly string[]> = {
  // `kJoyoKanji`: the 2,136 jōyō kanji of 2010 (general use) and the 4 forms the list allows
  // beside 4 of them (𠮟 and 叱, 剝 and 剥, 塡 and 填, 頰 and 頬)
  JOYO_KANJI: [
    '一丁七万丈三上下不与且世丘丙両並中串丸丹主丼久乏乗乙九乞乱乳乾亀了予争事二互五井亜亡交享京亭人仁今介',
    '仏仕他付仙代令以仮仰仲件任企伎伏伐休会伝伯伴伸伺似但位低住佐体何余作佳併使例侍供依価侮侯侵侶便係促俊',
    '俗保信修俳俵俸俺倉個倍倒候借倣値倫倹偉偏停健側偵偶偽傍傑傘備催傲債傷傾僅働像僕僚僧儀億儒償優元兄充兆',
    '先光克免児党入全八公六共兵具典兼内円冊再冒冗写冠冥冬冶冷凄准凍凝凡処凶凸凹出刀刃分切刈刊刑列初判別利',
    '到制刷券刹刺刻則削前剖剛剝剣剤剥副剰割創劇力功加劣助努励労効劾勃勅勇勉動勘務勝募勢勤勧勲勾匂包化北匠',
    '匹区医匿十千升午半卑卒卓協南単博占印危即却卵卸厄厘厚原厳去参又及友双反収叔取受叙口古句叫召可台叱史右',
    '号司各合吉同名后吏吐向君吟否含吸吹呂呈呉告周呪味呼命和咲咽哀品員哲哺唄唆唇唐唯唱唾商問啓善喉喚喜喝喩',
    '喪喫営嗅嗣嘆嘱嘲器噴嚇囚四回因団困囲図固国圏園土圧在地坂均坊坑坪垂型垣埋城域執培基埼堀堂堅堆堕堤堪報',
    '場塀塁塊塑塔塗塚塞塡塩填塾境墓増墜墨墳墾壁壇壊壌士壮声壱売変夏夕外多夜夢大天太夫央失奇奈奉奏契奔奥奨',
    '奪奮女奴好如妃妄妊妖妙妥妨妬妹妻姉始姓委姫姻姿威娘娠娯婆婚婦婿媒媛嫁嫉嫌嫡嬢子孔字存孝季孤学孫宅宇守',
    '安完宗官宙定宛宜宝実客宣室宮宰害宴宵家容宿寂寄密富寒寛寝察寡寧審寮寸寺対寿封専射将尉尊尋導小少尚就尺',
    '尻尼尽尾尿局居屈届屋展属層履屯山岐岡岩岬岳岸峠峡峰島崇崎崖崩嵐川州巡巣工左巧巨差己巻巾市布帆希帝帥師',
    '席帯帰帳常帽幅幕幣干平年幸幹幻幼幽幾庁広床序底店府度座庫庭庶康庸廃廉廊延廷建弁弄弊式弐弓弔引弟弥弦弧',
    '弱張強弾当彙形彩彫彰影役彼往征径待律後徐徒従得御復循微徳徴徹心必忌忍志忘忙応忠快念怒怖思怠急性怨怪恋',
    '恐恒恣恥恨恩恭息恵悔悟悠患悦悩悪悲悼情惑惜惧惨惰想愁愉意愚愛感慄慈態慌慎慕慢慣慨慮慰慶憂憎憤憧憩憬憲',
    '憶憾懇懐懲懸成我戒戚戦戯戴戸戻房所扇扉手才打払扱扶批承技抄把抑投抗折抜択披抱抵抹押抽担拉拍拐拒拓拘拙',
    '招拝拠拡括拭拳拶拷拾持指挑挙挟挨挫振挿捉捕捗捜捨据捻掃授掌排掘掛採探接控推措掲描提揚換握揮援揺損搬搭',
    '携搾摂摘摩摯撃撤撮撲擁操擦擬支改攻放政故敏救敗教敢散敬数整敵敷文斉斎斑斗料斜斤斥斬断新方施旅旋族旗既',
    '日旦旧旨早旬旺昆昇明易昔星映春昧昨昭是昼時晩普景晴晶暁暇暑暖暗暦暫暮暴曇曖曜曲更書曹曽替最月有服朕朗',
    '望朝期木未末本札朱朴机朽杉材村束条来杯東松板析枕林枚果枝枠枢枯架柄某染柔柱柳柵査柿栃栄栓校株核根格栽',
    '桁桃案桑桜桟梅梗梨械棄棋棒棚棟森棺椅植椎検業極楷楼楽概構様槽標模権横樹橋機欄欠次欧欲欺款歌歓止正武歩',
    '歯歳歴死殉殊残殖殴段殺殻殿毀母毎毒比毛氏民気水氷永氾汁求汎汗汚江池汰決汽沃沈沖沙没沢河沸油治沼沿況泉',
    '泊泌法泡波泣泥注泰泳洋洗洞津洪活派流浄浅浜浦浪浮浴海浸消涙涯液涼淑淡淫深混添清渇済渉渋渓減渡渦温測港',
    '湖湧湯湾湿満源準溝溶溺滅滋滑滝滞滴漁漂漆漏演漠漢漫漬漸潔潜潟潤潮潰澄激濁濃濫濯瀬火灯灰災炉炊炎炭点為',
    '烈無焦然焼煎煙照煩煮熊熟熱燃燥爆爪爵父爽片版牙牛牧物牲特犠犬犯状狂狙狩独狭猛猟猫献猶猿獄獣獲玄率玉王',
    '玩珍珠班現球理琴瑠璃璧環璽瓦瓶甘甚生産用田由甲申男町画界畏畑畔留畜畝略番異畳畿疎疑疫疲疾病症痕痘痛痢',
    '痩痴瘍療癒癖発登白百的皆皇皮皿盆益盗盛盟監盤目盲直相盾省眉看県真眠眺眼着睡督睦瞬瞭瞳矛矢知短矯石砂研',
    '砕砲破硝硫硬碁碑確磁磨礁礎示礼社祈祉祖祝神祥票祭禁禅禍福秀私秋科秒秘租秩称移程税稚種稲稼稽稿穀穂積穏',
    '穫穴究空突窃窒窓窟窮窯立竜章童端競竹笑笛符第筆等筋筒答策箇箋算管箱箸節範築篤簡簿籍籠米粉粋粒粗粘粛粧',
    '精糖糧糸系糾紀約紅紋納純紙級紛素紡索紫累細紳紹紺終組経結絞絡給統絵絶絹継続維綱網綻綿緊総緑緒線締編緩',
    '緯練緻縁縄縛縦縫縮績繁繊織繕繭繰缶罪置罰署罵罷羅羊美羞群羨義羽翁翌習翻翼老考者耐耕耗耳聖聞聴職肉肌肖',
    '肘肝股肢肥肩肪肯育肺胃胆背胎胞胴胸能脂脅脇脈脊脚脱脳腎腐腕腫腰腸腹腺膚膜膝膨膳臆臓臣臨自臭至致臼興舌',
    '舎舗舞舟航般舶舷船艇艦良色艶芋芝芯花芳芸芽苗苛若苦英茂茎茨茶草荒荘荷菊菌菓菜華萎落葉著葛葬蒸蓄蓋蔑蔵',
    '蔽薄薦薪薫薬藍藤藩藻虎虐虚虜虞虫虹蚊蚕蛇蛍蛮蜂蜜融血衆行術街衛衝衡衣表衰衷袋袖被裁裂装裏裕補裸製裾複',
    '褐褒襟襲西要覆覇見規視覚覧親観角解触言訂訃計討訓託記訟訪設許訳訴診証詐詔評詞詠詣試詩詮詰話該詳誇誉誌',
    '認誓誕誘語誠誤説読誰課調談請論諦諧諭諮諸諾謀謁謄謎謙講謝謡謹識譜警議譲護谷豆豊豚象豪貌貝貞負財貢貧貨',
    '販貪貫責貯貴買貸費貼貿賀賂賃賄資賊賓賛賜賞賠賢賦質賭購贈赤赦走赴起超越趣足距跡路跳践踊踏踪蹴躍身車軌',
    '軍軒軟転軸軽較載輝輩輪輸轄辛辞辣辱農辺込迅迎近返迫迭述迷追退送逃逆透逐逓途通逝速造連逮週進逸遂遅遇遊',
    '運遍過道達違遜遠遡遣適遭遮遵遷選遺避還那邦邪邸郊郎郡部郭郵郷都酌配酎酒酔酢酪酬酵酷酸醒醜醸采釈里重野',
    '量金釜針釣鈍鈴鉄鉛鉢鉱銀銃銅銘銭鋭鋳鋼錠錦錬錮錯録鍋鍛鍵鎌鎖鎮鏡鐘鑑長門閉開閑間関閣閥閲闇闘阜阪防阻',
    '附降限陛院陣除陥陪陰陳陵陶陸険陽隅隆隊階随隔隙際障隠隣隷隻雄雅集雇雌雑離難雨雪雰雲零雷電需震霊霜霧露',
    '青静非面革靴韓音韻響頂頃項順須預頑頒頓領頬頭頰頻頼題額顎顔顕願類顧風飛食飢飯飲飼飽飾餅養餌餓館首香馬',
    '駄駅駆駐駒騎騒験騰驚骨骸髄高髪鬱鬼魂魅魔魚鮮鯨鳥鳴鶏鶴鹿麓麗麦麺麻黄黒黙鼓鼻齢𠮟',
  ],
  // `kJinmeiyoKanji`: the 864 jinmeiyō kanji (allowed in given names besides the jōyō ones), with
  // the traditional forms of jōyō kanji the list names
  JINMEIYO_KANJI: [
    '丑丞乃之乎乘也云亘亙些亞亥亦亨亮仔伊伍伶伽佃佑佛侃來侑俄俐俠俣俱倖倦倭偲傭傳僞價儉儲允兎兒兜其冨冴凉',
    '凌凛凜凧凪凰凱函剩劉劍劫勁勒勳勺勿匁匡卜卯卷卽卿厨厩叉叡叢只叶吞吻吾哉哨哩啄喋喧喬單喰嘉嘗嘩噂噌嚴圃',
    '圈國圓團圭坐坦埜埴堯堰堵堺塙增壕壘壞壬壯壽夷奄奎套奧奬姥姪娃娩嬉孃孜孟宋宏宕宥寅寓寢實寬寵將專尖尤尭',
    '屑峨峯峻峽崚嵩嵯嶋嶺巌巖巢巫已巳巴巷巽帖帶幌幡庄庇庚庵廟廣廳廻廿弘弛彈彌彗彦彪彬從徠徵德徽忽怜恆恕恢',
    '恰悉悌惇惚惟惠惡惣惹惺愼慧憐應懷戊或戟戰戲托拂拔拜按挺挽捧捲捷捺掠掬揃揭搖搜摑摺撒撞撫播撰擊擢攝收敍',
    '敦斐斡斧斯於旭昂昊昌昏昴晃晄晋晏晒晚晝晟晦晨智暉暢曆曉曙曝曳曾朋朔李杏杖杜杭杵杷枇柊柏柑柘柚柴柾栖栗',
    '栞桂桐桔桧桶梁梓梛條梢梧梯梶棲椀椋椛椰椿楊楓楕楚楠楢楯榊榎榛榮槇槌槍槙槻樂樋樟樣樫樺樽橘橙橫檀檎檜檢',
    '櫂櫓櫛櫻欣欽歎此步歷殆毅每毘毬氣汀汐汝汲沌沓沫洛洲洵洸浩浬涉淀淋淚淨淳淵渚渥渴渾湊湘湛溜溢溫滉滯漕漣',
    '漱澁澪濕濡瀕瀧瀨灘灸灼烏焚焰煉煌煤熙燈燎燒燕燦燭燿爭爲爾牒牟牡牽犀狀狹狼猪獅獸玖玲珀珂珈珊琉琢琥琳琵',
    '琶瑚瑛瑞瑳瑶瓜瓢甥甫畠畢疊疋疏瘦皐皓盃盜盡眞眸瞥矩砥砦砧硯碎碓碗碧碩磐磯祁祇祐祕祢祷祿禄禎禪禮禰禱禽',
    '禾秤秦稀稔稜稟稻穗穣穰穹穿窄窪窺竣竪竺竿笈笙笠笹筈筑箔箕篇篠簞簾籾粟粥粹糊紐紗紘紬絃絆絢綜綠綴綸綺綾',
    '緋緖緣縞縣縱繡繫纂纏纖羚翔翠耀而耶耽聡聽肇肋肴胡胤脩脹腔膏臟臥與舜舵芙芥芦芭芹苑苔苺茄茅茉茜茸荻莉莊',
    '莞莫菅菖菩菫菱萄萊萌萠萩萬萱葡董葦葵葺蒐蒔蒙蒲蒼蓉蓑蓬蓮蔓蔣蔦蔭蕃蕉蕎蕗蕨蕪蕾薗薙薩薰藁藏藝藥蘇蘭虛',
    '蝦蝶螺蟬蟹蠟衞衿袈袴裝裟裡裳襖覽訊訣註詢詫誼諄諏諒諺謂謠讃讓豹貰賑賣賴赳跨蹄蹟輔輯輿轉轟辰辻辿迂迄迦',
    '迪逗這逞逢遁遙遥遼邑郁郞鄭酉醇醉醍醐醬釀釉釘釧銑鋒鋸錄錆錐錘錫鍊鍬鎧鎭鑄閃閏閤阿陀陷隈險隼雀雁雛雜雫',
    '霞靖靜鞄鞍鞘鞠鞭頁頌頗顚顯颯飜饗馨馳馴駈駕駿騷驍驗髮魁魯鮎鯉鯛鰯鱒鱗鳩鳳鳶鴨鴻鵜鵬鷄鷗鷲鷹鷺麒麟麿黃',
    '黎黑默黛鼎齊龍欄廊朗虜類猪神祥福諸都侮僧勉勤卑嘆器墨層悔憎懲敏暑梅海渚漢煮琢碑社祉祈祐祖祝禍禎穀突節',
    '練繁署者臭著視謁謹賓贈逸難響',
  ],
};

const isListScript = (script: FontDynamicScript): script is FontDynamicListScript =>
  script in SCRIPT_LISTS;

/** A list script's code points, ascending */
const listScriptCodePoints = (script: FontDynamicListScript) =>
  SCRIPT_LISTS[script]
    .flatMap((line) => Array.from(line, (character) => character.codePointAt(0) ?? 0))
    .sort((a, b) => a - b);

/**
 * A dynamic font script's code points, ascending, control characters left out.
 * @internal
 */
export const getFontDynamicScriptCodePoints = (script: FontDynamicScript): number[] =>
  isListScript(script)
    ? listScriptCodePoints(script)
    : listRanges(SCRIPT_RANGES[script]).filter((codePoint) => !isControlCodePoint(codePoint));

/**
 * Whether a code point is a control character (C0, DEL, C1): never a glyph, so a charset leaves
 * it out (a text file's line breaks and tabs).
 * @internal
 */
export const isControlCodePoint = (codePoint: number) =>
  codePoint < 0x20 || (codePoint >= 0x7f && codePoint <= 0x9f);
