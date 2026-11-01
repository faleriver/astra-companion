import { Box, Text } from '@chakra-ui/react';
export default function BottomTab(): JSX.Element {
  return <Box padding={3} borderTop="1px solid #354157" fontSize="11px" color="#aab6c9"><Text>本机模型 · 摄像头与屏幕捕获关闭</Text><Text>点击麦克风才会请求本次录音；完整权限中心在桌面版右上角。</Text></Box>;
}
