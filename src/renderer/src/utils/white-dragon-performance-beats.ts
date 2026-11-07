import type { WhiteDragonPerformanceAction, WhiteDragonPerformancePose } from './white-dragon-performance-motion';

type Beat = { seconds: number; kind: 'key' | 'breakdown'; label: string; intent: string };

function beat(seconds: number, kind: Beat['kind'], label: string, intent: string): Beat {
  return { seconds, kind, label, intent };
}

// Each mark is a whole-pose checkpoint. Eye, body and material changes keep
// their own original curves between marks, including their individual holds.
export const whiteDragonPerformanceBeats: Readonly<Record<WhiteDragonPerformanceAction, readonly Beat[]>> = {
  greet: [
    beat(.23, 'breakdown', '先看见你', '目光先对上，胸腰仍直，重心刚向画面右侧支撑腿移动。'),
    beat(.68, 'breakdown', '承重后再欠身', '骨盆已移到支撑腿，近侧膝开始松开。两只鞋底留在原位，裙衩顺着膝改变。'),
    beat(1.20, 'key', '致意停住', '垂眼、颈部与胸腰形成同一弧线。手势接在胸口旁，衣袖仍挂在上臂，翅膀只从翼根收拢。'),
    beat(1.72, 'breakdown', '支撑腿留住', '先抬胸和下巴，骨盆暂时留在支撑腿上；衣摆和链坠随后收势。'),
    beat(2.22, 'key', '重新对上目光', '视线已经抬回，站姿逐步复位，膝踝松开，鞋和拖尾接地点保持。'),
  ],
  nod: [
    beat(.13, 'breakdown', '预备点头', '眼睛先垂，颈部略带上扬的预备，胸、腰、双腿延续原姿。'),
    beat(.33, 'key', '确认重音', '下巴走短弧，眼睑随头部轻合；肩线、胸口、手和鞋的位置保持。'),
    beat(.65, 'breakdown', '抬眼收回', '眼睛先回到交流方向，下巴略微超过原位再放松。'),
  ],
  curious: [
    beat(.23, 'breakdown', '目光先探出', '眼睛追到目标，头还留在原位，躯干准备跟上。'),
    beat(1.08, 'key', '歪头看清楚', '脸与目光同向，肩腰跟随探过去，前侧膝自然放松。'),
    beat(1.54, 'key', '停一下观察', '保持视线与身体倾向，让尾巴的末端收稳。'),
    beat(2.36, 'breakdown', '松开姿态', '头先回到交流方向，肩和承重随后恢复。'),
  ],
  'look-around': [
    beat(.23, 'breakdown', '眼睛先向左', '眼睛先找到左侧目标，头和肩仍接近原姿。'),
    beat(.86, 'key', '左侧看清楚', '脸与胸口偏左，肩线形成方向，脚不换位。'),
    beat(1.18, 'breakdown', '眨眼换方向', '眨眼衔接目光转移，头和胸口分别沿自己的弧线转向。'),
    beat(1.99, 'key', '右侧看清楚', '脸、胸和目光先后到齐，在右侧短暂停住。'),
    beat(2.50, 'breakdown', '目光先回中', '视线返回对话方向，头和肩在后面完成收势。'),
  ],
  wink: [
    beat(.18, 'breakdown', '给你一个眼神', '视线停在你身上，头略微倾斜，准备单眼眨动。'),
    beat(.36, 'key', '单眼眨到位', '右眼闭合，左眼仍看着你，肩侧微抬。'),
    beat(.66, 'breakdown', '睁眼后留笑意', '眼睛打开后保留一点脸颊暖色，肩放下，尾巴收回。'),
  ],
  shy: [
    beat(.24, 'breakdown', '避开目光', '视线先滑向斜下方，头和肩晚一点跟随。'),
    beat(.53, 'breakdown', '目光先落下', '目光已经落低，头和肩才开始收。'),
    beat(1.28, 'key', '含羞收肩', '头低下来、肩往内收，承重偏向另一侧，脸颊颜色到位。'),
    beat(1.98, 'breakdown', '眨眼再偷看', '眨眼衔接抬头，脸颊还暖，翅膀继续自然收拢。'),
    beat(2.24, 'key', '偷偷抬眼', '眼睛先回到你身上，下巴还微低，肩部延续收拢姿态。'),
    beat(2.68, 'breakdown', '确认目光后再松开', '抬头确认目光，肩部和衣物随后收势。'),
  ],
  delight: [
    beat(.18, 'breakdown', '含住第一口气', '膝和胸同时收住，视线下沉，翼根准备展开。'),
    beat(.46, 'key', '第一下舒展', '胸口抬起、双膝舒展，笑眼与肩部形成第一下弹性；鞋底持续接地。'),
    beat(.68, 'breakdown', '落回弹性支撑', '膝重新吸收重量，胸稍回收，尾巴还在完成上一下。'),
    beat(.96, 'key', '睁眼歪头', '笑眼睁开，头和骨盆轻巧换向。胸肩第二下更轻，翼尾延续第一次舒展的收势。'),
    beat(1.62, 'breakdown', '笑意与尾尖收住', '身体安定后，尾尖与脸颊色留下短暂余韵。'),
  ],
  proud: [
    beat(.37, 'breakdown', '先站稳', '先把重心交给支撑腿、目光抬高，胸随后舒展。'),
    beat(1.10, 'key', '抬下巴留神态', '胸口打开、下巴抬起，半眯的目光保持在对话方向。'),
    beat(1.68, 'key', '稳住姿态', '承重与抬头形成一条完整轮廓，尾巴到位。'),
    beat(2.38, 'breakdown', '先松表情', '目光和下巴先放松，骨盆与衣饰随后复位。'),
  ],
  listen: [
    beat(.20, 'breakdown', '立即看向说话人', '眼睛先对齐，头、胸和承重随后向同一方向安定。'),
    beat(.50, 'breakdown', '头跟上视线', '视线固定，侧头跟上，胸腰保持安静。'),
    beat(.98, 'key', '稳稳听着', '头略侧，肩放低，双脚接地。保留姿态，等说话人说完。'),
    beat(1.41, 'breakdown', '保持姿态眨眼', '眼睑短暂闭合，头、胸和下半身继续保持倾听。'),
    beat(1.71, 'breakdown', '睁眼后继续听', '睁眼后立刻回到刚才的注视，肩与胸腰保留倾听姿态。'),
    beat(2.28, 'key', '轻点表示听到', '下巴给出一次短回应，胸腰仍延续倾听姿态。'),
    beat(2.63, 'breakdown', '轻点后复位', '下巴收回，眼睛继续朝着说话人。'),
  ],
  ponder: [
    beat(.27, 'breakdown', '先抬目光', '眼睛抬向斜上方，脸、胸稍晚移动。'),
    beat(1.17, 'key', '留在思考位置', '眼睛、下巴与头倾形成同一个方向，肩线和腰身保持安定。'),
    beat(2.40, 'breakdown', '想到了', '眨眼把目光交回对话方向，头和胸还在途中。'),
    beat(2.58, 'key', '重新看向你', '眼睛落回来，头接着转回，身体轻轻放松。'),
  ],
  warm: [
    beat(.52, 'breakdown', '松肩靠近', '先放下肩，保持轻微倾向，目光柔和地留在对话方向。'),
    beat(1.03, 'key', '柔和的慢眨', '下巴稍收，眼睑慢慢合上，胸口没有额外欠身。'),
    beat(1.86, 'key', '睁眼停住', '恢复目光，身体继续放松，尾尖保持轻微余势。'),
    beat(2.37, 'breakdown', '安静收回', '先收身体倾向，眼神和衣饰较晚回到自然站姿。'),
  ],
  surprised: [
    beat(.12, 'breakdown', '眼睛先抬', '目光先抬高，肩和胸口在下一拍向后收。'),
    beat(.31, 'key', '愣住的轮廓', '下巴、胸口和肩线共同向后，眼睛保持高视线，鞋的位置保持。'),
    beat(.74, 'breakdown', '眨眼回过神', '眨眼和回落的视线先松开，翅膀与尾尖仍在收势。'),
    beat(.99, 'key', '回到交流方向', '肩已放下，头和胸口略向前接住，随后回到站姿。'),
  ],
};

type Channel = { id: keyof WhiteDragonPerformancePose; label: string; group: string; min: number; max: number };

function channel(id: Channel['id'], label: string, group: string, min = -1, max = 1): Channel {
  return { id, label, group, min, max };
}

export const whiteDragonPerformanceChannels: readonly Channel[] = [
  channel('gazeX', '左右视线', '注意力'), channel('gazeY', '上下视线', '注意力'),
  channel('leftBlink', '左眼闭合', '注意力', 0), channel('rightBlink', '右眼闭合', '注意力', 0),
  channel('blush', '脸颊颜色', '注意力', 0),
  channel('headPitch', '点头与抬头', '头颈'), channel('headYaw', '左右转头', '头颈'), channel('headRoll', '侧倾头部', '头颈'),
  channel('lean', '身体侧移', '胸腰与肩'), channel('turn', '胸腰朝向', '胸腰与肩'),
  channel('spineFlex', '胸腰屈伸', '胸腰与肩'), channel('breath', '胸廓呼吸', '胸腰与肩'), channel('shrug', '肩部起落', '胸腰与肩'),
  channel('upperArm', '上臂', '手势'), channel('forearm', '前臂', '手势'), channel('wrist', '手腕', '手势'),
  channel('hipShift', '骨盆承重', '腿与站姿'), channel('hipTurn', '骨盆朝向', '腿与站姿'),
  channel('nearKnee', '前景膝盖', '腿与站姿', 0), channel('farKnee', '后景膝盖', '腿与站姿', 0),
  channel('nearAnkle', '前景脚踝', '腿与站姿'), channel('farAnkle', '后景脚踝', '腿与站姿'),
  channel('wing', '翼根展收', '龙族特征'), channel('tail', '尾根曲线', '龙族特征'),
];
