"""Print the actual indexed pose or validate its exact static layer recipe."""
import argparse,json
from pathlib import Path
from material_gate import composition_gate
from fresh_sources import verify_selection_sources

def validate_selection(pose, view, mode='same_pose_static', freeze_directory=None):
    result=composition_gate(view,[x for x in view['parts'] if x['visible']],mode)
    fresh=verify_selection_sources(pose,view,freeze_directory)
    result['fresh_source_check']=fresh
    result['checked_at']=fresh['checked_at']
    if not fresh['pass']:
        result['allowed']=False
        result['reasons']+=fresh['reasons']
    return result

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('pose',help='Qualified astra.upperbody:Bxx or Bxx')
    p.add_argument('--view',help='View suffix from the pose index')
    p.add_argument('--mode',default='same_pose_static',choices=['same_pose_static','animation'])
    p.add_argument('--index',type=Path,default=Path(__file__).parent/'upperbody_material_project.json',
                   help='Material project index to inspect; fresh byte checks still apply')
    a=p.parse_args();qualified=a.pose if ':' in a.pose else 'astra.upperbody:'+a.pose
    project=json.loads(a.index.read_text())
    pose=next((x for x in project['poses'] if x['id']==qualified),None)
    if pose is None:p.error('Unknown qualified pose')
    if not a.view:print(json.dumps(pose,ensure_ascii=False,indent=2));return
    view=next((x for x in pose['views'] if x['view']==a.view),None)
    if view is None:p.error('This view has no verified material recipe')
    result=validate_selection(pose,view,a.mode,Path(__file__).parent.parent/'phase0')
    print(json.dumps(result,ensure_ascii=False,indent=2))
    if not result['allowed']:raise SystemExit(2)

if __name__=='__main__':main()
