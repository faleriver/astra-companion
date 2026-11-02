import { Box, Button } from '@chakra-ui/react';
export default function TitleBar(): JSX.Element {
  return <Box position="fixed" top={0} left={0} width="100vw" height="30px" bg="#172033" color="white" display="flex" alignItems="center" justifyContent="space-between" paddingX={3} zIndex={1000}>
    <Box fontSize="12px" flex="1" css={{WebkitAppRegion:"drag"}}>✦ Astra Companion · 本机 AI 角色</Box>
    <Box display="flex" gap={1} css={{WebkitAppRegion:"no-drag"}}><Button size="xs" onClick={() => window.astra?.windowMinimize()} aria-label="最小化">−</Button><Button size="xs" onClick={() => window.astra?.windowMaximize()} aria-label="最大化或还原">□</Button><Button size="xs" onClick={() => window.astra?.windowClose()} aria-label="退出应用">×</Button></Box>
  </Box>;
}
