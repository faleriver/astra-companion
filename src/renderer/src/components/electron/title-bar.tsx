import { FiStar, FiMinus, FiSquare, FiX } from 'react-icons/fi';
export default function TitleBar(): JSX.Element {
  return <header className="app-titlebar"><span><FiStar aria-hidden="true"/>Astra Companion</span><div>
    <button onClick={()=>void window.astra?.windowMinimize()} aria-label="最小化" title="最小化"><FiMinus/></button>
    <button onClick={()=>void window.astra?.windowMaximize()} aria-label="最大化或还原" title="最大化或还原"><FiSquare/></button>
    <button className="titlebar-close" onClick={()=>void window.astra?.windowClose()} aria-label="关闭窗口" title="关闭窗口"><FiX/></button>
  </div></header>;
}
