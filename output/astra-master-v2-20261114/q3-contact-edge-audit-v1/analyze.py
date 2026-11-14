"""Read-only analysis of B28 contact/foreground. Writes diagnostic artifacts only here."""
from pathlib import Path
from PIL import Image,ImageDraw
import numpy as np, json,hashlib,datetime
D=Path(__file__).resolve().parent; V=D.parent/'q3-contact-repairs-v2'; S=D.parent/'q3-contact-repairs-v1/source/B28-source.png'
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
inputs=[S]+[V/n for n in ['build_interface.py','refine_inherited_r4.py','hand-foreground.png','hand-foreground-alpha-r4.png','rest-contact-shadow-and-edge.png','B28-hand-removed-backing.png','B28-rest-recomposed.png','proposed-full-backing-mask.png']]
before={str(p):sha(p) for p in inputs}
load=lambda p:np.array(Image.open(p).convert('RGBA'))
s=load(S);h=load(V/'hand-foreground.png');b=load(V/'B28-hand-removed-backing.png');c=load(V/'rest-contact-shadow-and-edge.png');a=h[:,:,3].astype(float)/255;paint=np.array(Image.open(V/'proposed-full-backing-mask.png'))>0
no_contact=np.array(Image.alpha_composite(Image.fromarray(b),Image.fromarray(h)))
rest=np.array(Image.alpha_composite(Image.alpha_composite(Image.fromarray(b),Image.fromarray(c)),Image.fromarray(h)))
Image.fromarray(no_contact).save(D/'diagnostic-zero-motion-contact-off.png')
y=lambda rgb:np.dot(rgb[...,:3],[.2126,.7152,.0722])
sy=y(s);by=y(b);ny=y(no_contact);low=paint&(h[:,:,3]<255);dark=paint&(sy<150);aa=paint&(h[:,:,3]>0)&(h[:,:,3]<255)
# Solving the static source over the newly painted backing. This is a feasibility test, not a foreground solution:
# B_new is known but B_old under antialiased edges is not. Out-of-range F proves current alpha cannot reproduce S over B_new.
f=np.divide(s[:,:,:3].astype(float)-(1-a[:,:,None])*b[:,:,:3],a[:,:,None],out=np.zeros_like(s[:,:,:3],dtype=float),where=a[:,:,None]>0)
minimum_a=np.max(np.maximum((b[:,:,:3].astype(float)-s[:,:,:3])/np.maximum(b[:,:,:3],1),0),axis=2)
outof=aa&np.any((f<0)|(f>255),axis=2)
changed=np.any(no_contact!=s,axis=2)&paint
shadow=(c[:,:,3]>0)
# Named locations are screen/source pixel coordinates, not anatomical anchors or digit labels.
locations=[((500,458),'upper silhouette line largely retained'),((500,470),'lower edge of top visible finger / contact boundary; undercovered dark line'),((500,473),'upper boundary of next visible finger; line excluded'),((500,484),'visible finger edge partially retained'),((500,485),'dark edge fully excluded'),((500,497),'next visible finger edge strongly attenuated'),((500,500),'next finger upper edge attenuated'),((490,511),'lowest finger/palm dark boundary strongly attenuated'),((445,528),'pink palm rim fully outside current mask'),((445,530),'dark palm silhouette/contact junction fully excluded'),((530,477),'tip lower outline fully excluded'),((535,501),'tip dark edge strongly attenuated'),((500,471),'gray cloth gap next to finger; candidate cloth-side contact shadow'),((490,514),'cloth-side diffuse darkness below hand; candidate contact shadow'),((445,532),'cloth-side dark band below palm; candidate contact shadow'),((530,481),'known sleeve point correctly excluded'),((449,505),'opaque skin interior retained')]
samples=[]
for (x0,y0),label in locations:
 aa0=float(a[y0,x0]); samples.append({'xy':[x0,y0],'visual_note':label,'source_RGB':s[y0,x0,:3].tolist(),'hand_alpha_u8':int(h[y0,x0,3]),'hand_RGB':h[y0,x0,:3].tolist(),'backing_RGB':b[y0,x0,:3].tolist(),'contact_alpha_u8':int(c[y0,x0,3]),'zero_motion_without_contact_RGB':no_contact[y0,x0,:3].tolist(),'source_Y_encoded':round(float(sy[y0,x0]),3),'zero_motion_without_contact_Y_encoded':round(float(ny[y0,x0]),3),'delta_Y_encoded':round(float(ny[y0,x0]-sy[y0,x0]),3),'minimum_feasible_alpha_against_new_backing_u8':round(float(minimum_a[y0,x0]*255),2),'inverted_F_against_new_backing':np.round(f[y0,x0],2).tolist() if aa0>0 else None,'classification_is_visual_candidate_not_anatomical_ground_truth':True})
# Comparison sheet: preserve source-resolution nearest zoom; no retouching or adjusted foreground.
box=(420,450,550,540);tw,th=520,360;labels=['Source / exact rest','Zero motion, contact off','Existing 0.5 px lift','Existing 3 px lift'];imgs=[s,no_contact,load(V/'diagnostic/lift-0.5.png'),load(V/'diagnostic/lift-3.png')]
canvas=Image.new('RGB',(tw*4,th+35),'#283343');dr=ImageDraw.Draw(canvas)
for k,(label,im) in enumerate(zip(labels,imgs)):
 canvas.paste(Image.fromarray(im).crop(box).resize((tw,th),Image.Resampling.NEAREST).convert('RGB'),(k*tw,35));dr.text((k*tw+8,10),label,fill='white')
canvas.save(D/'zero-motion-vs-lift-diagnostic.png')
# Actual source alpha as a grayscale diagnostic alongside source and hand over checker.
mask=Image.fromarray(h[:,:,3]).convert('RGB');sheet=Image.new('RGB',(tw*3,th+35),'#283343');draw=ImageDraw.Draw(sheet)
for k,(name,im)in enumerate([('Source',Image.fromarray(s)),('Hand alpha r4',mask),('Rest contact RGBA on gray',Image.alpha_composite(Image.new('RGBA',(900,1200),'#808080'),Image.fromarray(c)))]):
 sheet.paste(im.crop(box).resize((tw,th),Image.Resampling.NEAREST).convert('RGB'),(k*tw,35));draw.text((k*tw+8,10),name,fill='white')
sheet.save(D/'actual-ownership-layers.png')
# Three display backgrounds make remaining source fringe visible; they do not determine missing true F.
show=Image.new('RGB',(tw*3,th+35),'#283343');dr=ImageDraw.Draw(show)
for k,bg in enumerate(['#ffffff','#202020','#54a191']):
 im=Image.alpha_composite(Image.new('RGBA',(900,1200),bg),Image.fromarray(h));show.paste(im.crop(box).resize((tw,th),Image.Resampling.NEAREST).convert('RGB'),(k*tw,35));dr.text((k*tw+8,10),'Unmodified hand over '+bg,fill='white')
show.save(D/'hand-background-diagnostic.png')
# Source/alpha/no-contact cross-section at x500 in original coordinates, individual rows legible.
rows=range(454,519);chart=Image.new('RGB',(1040,25*len(rows)+36),'#f1f2f5');dr=ImageDraw.Draw(chart);dr.text((8,10),'x=500 | y | original RGB | hand alpha | new backing RGB | no-contact RGB | delta encoded Y',fill='black')
for i,yy in enumerate(rows):
 yp=36+i*25;rgb=s[yy,500,:3];alpha=int(h[yy,500,3]);bg=b[yy,500,:3];out=no_contact[yy,500,:3]
 dr.text((8,yp+5),str(yy),fill='black')
 for xx,col,tx in [(60,rgb,repr(rgb.tolist())),(270,[alpha]*3,str(alpha)),(420,bg,repr(bg.tolist())),(650,out,repr(out.tolist()))]:
  dr.rectangle((xx,yp,xx+35,yp+23),fill=tuple(map(int,col)));dr.text((xx+42,yp+5),tx,fill='black')
 dr.text((880,yp+5),f'{ny[yy,500]-sy[yy,500]:+.2f}',fill='black')
chart.save(D/'cross-section-x500.png')
reg=[]
for xx,lo,hi in [(500,454,519),(445,524,534),(490,507,518),(530,469,482),(535,493,509)]:
 for yy in range(lo,hi):reg.append({'x':xx,'y':yy,'source_rgb':s[yy,xx,:3].tolist(),'alpha':int(h[yy,xx,3]),'backing_rgb':b[yy,xx,:3].tolist(),'no_contact_rgb':no_contact[yy,xx,:3].tolist()})
(D/'cross-sections.json').write_text(json.dumps(reg,indent=2)+'\n')
first=load(V/'diagnostic/lift-0.5.png');first_step=np.abs(first[:,:,:3].astype(float)-s[:,:,:3])[paint];switch_only=np.abs(no_contact[:,:,:3].astype(float)-s[:,:,:3])[paint];move_only=np.abs(first[:,:,:3].astype(float)-no_contact[:,:,:3])[paint]
report={'schema':'astra.b28.contact-edge-readonly-audit.v1','at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'source_size':[s.shape[1],s.shape[0]],'source_all_alpha_255_in_paint':bool((s[:,:,3][paint]==255).all()),'all_stored_hand_RGB_equal_flattened_source_where_alpha_nonzero':bool(np.array_equal(h[h[:,:,3]>0,:3],s[h[:,:,3]>0,:3])),'rest_recompose_pixel_differences':int(np.any(rest!=s,axis=2).sum()),'rest_contact_alpha_is_binary_0_or_255':bool(np.isin(c[:,:,3],[0,255]).all()),'rest_contact_exactly_equals_paint_and_hand_alpha_lt255':bool(np.array_equal(shadow,paint&(h[:,:,3]<255))), 'counts':{'paint':int(paint.sum()),'contact':int(shadow.sum()),'contact_at_hand_alpha0':int((shadow&(h[:,:,3]==0)).sum()),'contact_at_fractional_hand_alpha':int((shadow&aa).sum()),'fractional_hand_alpha_inside_paint':int(aa.sum()),'zero_motion_contact_off_changed_pixels':int(changed.sum()),'zero_motion_contact_off_changed_RGB_channels':int((no_contact[paint,:3]!=s[paint,:3]).sum()),'source_dark_Ylt150_inside_paint':int(dark.sum()),'dark_pixels_hand_alpha_le64':int((dark&(h[:,:,3]<=64)).sum()),'dark_pixels_hand_alpha0':int((dark&(h[:,:,3]==0)).sum()),'fractional_alpha_inverse_foreground_out_of_range_against_new_backing':int(outof.sum())},'dark_pixel_contact_off_Y_delta':{'median':float(np.median((ny-sy)[dark])),'max':float(np.max((ny-sy)[dark]))},'first_step_ablation_encoded_RGB_MAE_inside_paint':{'source_to_existing_lift_0_5':float(first_step.mean()),'source_to_zero_motion_contact_off':float(switch_only.mean()),'zero_motion_contact_off_to_existing_lift_0_5':float(move_only.mean()),'limit':'These are alternative ablations, not additive causal percentages.'},'sample_coordinates':samples,'formulas':{'current_no_contact':'C = alpha * S_flat + (1-alpha) * B_new','rest_with_contact':'Where alpha<1, opaque contact stores S_flat, hence alpha*S_flat+(1-alpha)*S_flat=S_flat. Zero difference is by construction.','inverse_test_only':'F_test=(S_flat-(1-alpha)*B_new)/alpha. B_new is not known original B_old; test is feasibility only, never a valid unique unmatting solution.','actual_unmatting_contract':'S_flat=coverage*F_unassociated+(1-coverage)*B_old. Recover only with a defensible B_old estimate and coverage; alpha=0 excluded contour cannot be repaired by RGB division.'},'premultiply_diagnosis':'Existing cv2 warp premultiplies before interpolation and unpremultiplies after; that sequence is appropriate. The issue is source RGB and matte/contact ownership before warping, not proof of a second WebGL premultiply bug.','limits':['Flat source does not identify the exact original coverage, foreground RGB or cloth-side shadow separately.','Dark pixels and coordinate annotations are diagnostic/visual categories, not automatic ownership or anatomy labels.','No source PNG/alpha, production build or user configuration modified.','No proposed layer separation is approved by this audit.'], 'input_hashes_before':before,'input_hashes_after':{str(p):sha(p) for p in inputs}}
report['input_bytes_unchanged']=report['input_hashes_before']==report['input_hashes_after']
(D/'audit.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:report[k]for k in ['counts','dark_pixel_contact_off_Y_delta','first_step_ablation_encoded_RGB_MAE_inside_paint','input_bytes_unchanged']},indent=2))
