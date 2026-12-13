"""Rear body fittings of the 982 GT4 RS Clubsport, authored in metres."""
from math import atan2, copysign, cos, pi, sin, sqrt

from body import REAR, contour_points, deck_y, ease, mix, profile, side_point, side_x, tail_max_x, tail_y, valance_h


def _unit(vector):
    length = sqrt(sum(x*x for x in vector))
    return tuple(x/length for x in vector)


def _cross(a, b):
    return (a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0])


def _surface(s, h):
    """A horizontal path from the bumper centre, round its corner and onto the flank."""
    t = abs(s)
    sign = copysign(1, s)
    if t <= .72:
        return s, h, tail_y(s, h)
    if t < 1.10:
        f = (t-.72)/.38
        x = sign * (.72 + (tail_max_x(h)-.72) * (1-(1-f)**2))
        return x,h,tail_y(x,h)
    # The side panel is lofted on warped drawing stations. Find it by the desired
    # actual longitudinal position instead of stretching the lenses by station number.
    z=tail_y(tail_max_x(h),h)+(t-1.10)*1.10
    lo,hi=REAR,-1.35
    for _ in range(17):
        mid=.5*(lo+hi)
        if side_point(sign,h,mid)[2]<z:
            lo=mid
        else:
            hi=mid
    return side_point(sign,h,.5*(lo+hi))


def _skin(s, h, offset):
    p = _surface(s,h)
    ds = tuple(b-a for a,b in zip(_surface(s-.0005,h),_surface(s+.0005,h)))
    dh = tuple(b-a for a,b in zip(_surface(s,h-.0005),_surface(s,h+.0005)))
    normal = _unit(_cross(dh,ds))
    return tuple(a+b*offset for a,b in zip(p,normal))


def _rings(b, name, rings, mat, flip=False):
    n = len(rings[0])
    faces = []
    for j in range(len(rings)-1):
        for i in range(n):
            a=j*n+i
            c=j*n+(i+1)%n
            face=(a,c,c+n,a+n)
            faces.append(face[::-1] if flip else face)
    return b.mesh(name,[p for ring in rings for p in ring],faces,mat)


def _paint_sections(b):
    """Horizontal rays through the visible bumper, including its rolled deck edge."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    verts, faces = [], []
    for obj in b.parent.children:
        if obj.type != 'MESH' or obj.data.materials[0] != b.materials['paint']:
            continue
        if not any(v.co.y > 1.29 for v in obj.data.vertices):
            continue
        base = len(verts)
        verts.extend((v.co.x, v.co.z, -v.co.y) for v in obj.data.vertices)
        faces.extend(tuple(base + i for i in face.vertices) for face in obj.data.polygons)
    paint = BVHTree.FromPolygons(verts, faces)

    def sample(angle, h):
        direction = Vector((sin(angle), 0., -cos(angle)))
        eye = Vector((0.,h,-1.29)) + 3 * direction
        pos, _, _, _ = paint.ray_cast(eye, -direction, 3.5)
        if pos is not None:
            r = pos.x*direction.x + (pos.z+1.29)*direction.z
            if r > .64:
                return r
        # A ray exactly on a panel edge can fall between two float triangles.
        # Interpolate immediately adjacent parallel cuts across that joint.
        for dy in (.0004,.0015,.004):
            hits = [paint.ray_cast(eye+Vector((0.,dh,0.)), -direction,3.5)[0]
                    for dh in (-dy,dy)]
            radii = [p.x*direction.x+(p.z+1.29)*direction.z for p in hits if p is not None]
            radii = [r for r in radii if r > .64]
            if radii:
                return sum(radii)/len(radii)
        raise ValueError(f'Optic leaves paint at angle={angle:.3f}, height={h:.3f}')
    return sample


def _at_radius(angle, height, radius):
    return sin(angle) * radius, height, -1.29 - cos(angle) * radius


def _recess_lamp_bed(b, sign, angle0, angle1, lower, upper, backing):
    import bmesh
    for obj in b.parent.children:
        if obj.type != 'MESH' or obj.data.materials[0] != b.materials['paint']:
            continue
        mesh = obj.data
        def near(co):
            return co.x*sign>.34 and co.y>1.47 and .593<co.z<.855
        if not any(near(v.co) for v in mesh.vertices):
            continue
        bm=bmesh.new()
        bm.from_mesh(mesh)
        edges=[e for e in bm.edges if (near(e.verts[0].co) or near(e.verts[1].co))
               and e.calc_length()>.018]
        if edges:
            bmesh.ops.subdivide_edges(bm,edges=edges,cuts=2,use_grid_fill=True)
        for vertex in bm.verts:
            co=vertex.co
            if not near(co):
                continue
            a=atan2(sign*co.x, co.y-1.29)
            u=(a-angle0)/(angle1-angle0)
            if not -.015<u<1.015:
                continue
            t=max(0.,min(1.,u))
            lo,hi=lower(t),upper(t)
            edge=min(co.z-lo,hi-co.z)
            if edge<-.012:
                continue
            v=max(0.,min(1.,(co.z-lo)/max(.001,hi-lo)))
            old=sqrt(co.x**2 + (co.y-1.29)**2)
            bed=backing(t,v)-.007
            blend=ease(-.012,.002,edge)*ease(-.015,.008,u)*ease(1.015,.992,u)
            if bed<old:
                r=mix(old,bed,blend)
                co.x=sign*sin(a)*r
                co.y=1.29+cos(a)*r
        bm.normal_update()
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()


def _lens(b, sign, sample):
    # The upper shoulder carries a deep, rounded lens. Its lower-front corner
    # rises with the aft side of the wheel arch and meets the upper rim at a tip.
    lower = profile([(0,.727),(.018,.707),(.08,.689),(.28,.673),(.49,.664),
                     (.70,.664),(.80,.674),(.89,.692),(.97,.720),(1,.735)])
    upper = profile([(0,.727),(.015,.747),(.08,.757),(.27,.762),(.50,.768),
                     (.66,.781),(.76,.791),(.87,.773),(.96,.748),(1,.735)])
    angle0 = atan2(.426, -1.29 - tail_y(.426,.727))
    angle1 = atan2(side_x(.735,-1.55), .260)
    def angle(t):
        return sign * mix(angle0, angle1, t)

    # Fit two contact rails to the lamp's opening, independent of the deeper
    # paint behind it. Across each section the lens has only a slight crown.
    stations = [k/40 for k in range(41)]
    def fair_rail(heights):
        rs = [sample(angle(t),heights(t)) for t in stations]
        for _ in range(4):
            rs[1:-1] = [.25*(left+2*v+right) for left,v,right in zip(rs,rs[1:],rs[2:])]
        return profile(list(zip(stations,rs)))
    foot_at, brow_at = fair_rail(lower), fair_rail(upper)

    def backing(t,v):
        return mix(foot_at(t),brow_at(t),v) + .004*sin(pi*v)*sin(pi*t)
    def lens_point(t,v,extra=0):
        h=mix(lower(t),upper(t),v)
        return _at_radius(angle(t),h,backing(t,v)+.005+extra)
    # The shell includes a recessed socket under the formed optic, leaving the
    # rest of the upper quarter and its rolled shoulder in their original shape.
    _recess_lamp_bed(b,sign,angle0,angle1,lower,upper,backing)
    def grid_point(u,v,glass):
        t=(1-cos(pi*u))*.5
        if glass:
            t=mix(.004,.996,t)
            v=mix(.035,.965,v)
        return lens_point(t,v,.0022 if glass else 0.)
    b.grid('Tail light bonded edge', 84, 14, lambda u,v:grid_point(u,v,False),
           'rubber', flip=sign>0)
    b.grid('Smoked tail light lens', 88, 15, lambda u,v:grid_point(u,v,True),
           'optic', flip=sign>0)

    for edge in [0,1]:
        def wall(u,v):
            t=(1-cos(pi*u))*.5
            h = upper(t) if edge else lower(t)
            radius = mix(min(sample(angle(t),h),backing(t,edge))-.008,backing(t,edge)+.005,v)
            return _at_radius(angle(t), h, radius)
        b.grid('Tail housing moulded sidewall', 84, 3, wall, 'trim', flip=(sign>0)==bool(edge))

    def blade(name, start, end, heights, width, material):
        def point(u, v):
            s = mix(start, end, u)
            taper = .08 + .92 * sin(pi * u) ** .45
            h = mix(heights[0], heights[1], u) + .008 * sin(pi * u)
            h += (v - .5) * width * taper
            t = (s-.426)/.919
            ordinate = (h-lower(t))/(upper(t)-lower(t))
            return lens_point(t,ordinate,.0032)
        b.grid(name, 52, 4, point, material, flip=sign > 0)
    blade('Upper tail light guide', .484, 1.295, (.731, .734), .010, 'brake')
    blade('Lower tail light guide', .496, 1.245, (.712, .715), .006, 'brake')
    blade('Tail light reversing diode', .492, .582, (.704, .700), .004, 'reverse')


def _bridge_and_badges(b):
    def bridge(u,v):
        s=mix(-.473,.473,u)
        h=mix(.705,.749,v)+.004*(2*u-1)**2
        return _skin(s,h,.010+.003*sin(pi*v))
    b.grid('Tailgate gloss infill',48,6,bridge,'trim',flip=True)
    # Raised individual letters follow each tangent of the curved tailgate.
    for i,letter in enumerate('PORSCHE'):
        x=(3-i)*.0475
        pos = _skin(x,.727,.015)
        b.text('Tailgate letter '+letter,letter,pos,.0182,'lettering',
               horizontal=(-1,0,-(tail_y(x+.001,.727)-tail_y(x-.001,.727))/.002))
    b.text('Rear model script','GT4 RS Clubsport',_skin(0,.620,.007),.024,'wheel',
           horizontal=(-1.15,0,0),vertical=(-.21,1,0))

    # Rolled, body-colour ducktail capping the rear deck above the lamps.
    def lip(u,v):
        span = tail_max_x(.76) * .919
        x = mix(-span, span, u)
        taper = max(0., 1 - (x / span) ** 4)
        h = deck_y(x, REAR)
        back = tail_y(x, h - .012) - .030 * taper
        front = tail_y(x, h) + .082 * taper
        z = mix(back, front, v)
        crest = mix(h - .008, deck_y(x, front) + .0007, v)
        return x, crest + .023 * taper * (1-v)**1.25, z
    b.grid('Sweeping integral deck spoiler',72,8,lip,'paint',flip=True)
    b.grid('Deck spoiler rolled trailing face',72,3,
           lambda u,v:(lambda p:(p[0],p[1]-.022*(1-v)*(max(.0,1-abs(2*u-1)**4)**.55),p[2]+.004*(1-v)))(lip(u,0)),
           'paint',flip=True)


def _opening_ring(x,h,width,height,r,angle=0):
    # Rounded rectangle in the rear elevation. Subtly canted outer corners follow the valance.
    path=[]
    for cx,cy,k in [(width/2-r,height/2-r,0),(-width/2+r,height/2-r,1),
                    (-width/2+r,-height/2+r,2),(width/2-r,-height/2+r,3)]:
        for j in range(7):
            a=(k+j/6)*pi/2
            dx,dy=cx+r*cos(a),cy+r*sin(a)
            path.append((x+dx*cos(angle)-dy*sin(angle),h+dx*sin(angle)+dy*cos(angle)))
    return path


def _underbody(b, sample):
    # The body skin ends at valance_h. The three open tunnels project back into that
    # volume, allowing the graphite bevels and actual silencer tubes to cast shadows.
    edge = tail_max_x(.16) - .002
    floor = lambda x: .128 + .026 * (abs(x) / edge)**3
    def face(x,v,inset=0):
        h=mix(floor(x),valance_h(x),v)
        return x,h,tail_y(x,h)+.009*(1-v)**2+inset

    low,high=.060,.858
    inner=lambda v:.249+.042*v
    outer=lambda v:.624-.015*v
    center=lambda v:.217-.044*v
    def strip(name,lo,hi,v0,v1,width_steps,vertical_steps):
        def pt(u,w):
            v=mix(v0,v1,w)
            return face(mix(lo(v),hi(v),u),v)
        b.grid(name,width_steps,vertical_steps,pt,'carbon',flip=True)
    strip('Diffuser upper crossmember',lambda v:-edge,lambda v:edge,high,1,68,5)
    strip('Diffuser hem',lambda v:-edge,lambda v:edge,0,low,68,2)
    for sign in [-1,1]:
        for label,left,right in [('Diffuser tunnel divider',center,inner),
                                 ('Diffuser outer return',outer,lambda v:edge)]:
            lo,hi=(left,right) if sign==1 else (lambda v:-right(v),lambda v:-left(v))
            strip(label,lo,hi,low,high,16,12)
    b.tube('Diffuser upper moulded lip',[face(mix(-edge,edge,i/84),1,-.0008)
                                           for i in range(85)],.0038,'trim',8)

    def channel(name,lo,hi,depth):
        # A square perimeter matches the fascia opening exactly. Corner radii increase
        # into the recess as the mould draft carries its roof and walls towards the throat.
        def ring(horizontal,vertical,rounding,d):
            out=[]
            for i in range(64):
                a=2*pi*i/64
                x,y=cos(a),sin(a)
                m=max(abs(x),abs(y))
                sx=x/((1-rounding)*m+rounding)
                sy=y/((1-rounding)*m+rounding)
                v=mix(low,high,.5+.5*vertical*sy)
                x=mix(lo(v),hi(v),.5+.5*horizontal*sx)
                out.append(face(x,v,d))
            return out
        a=ring(1,1,0,0)
        r=ring(.987,.974,.14,-.0040)
        lip=ring(.953,.905,.22,.005)
        wall=ring(.830,.698,.32,depth*.73)
        back=ring(.772,.605,.39,depth)
        _rings(b,name+' moulded reveal',[a,r,lip],'carbon',True)
        _rings(b,name+' inclined sidewalls',[lip,wall,back],'trim',True)
        _rings(b,name+' internal face',[back,ring(.002,.002,.39,depth+.010)],'grille',True)

    channel('Central undertray throat',lambda v:-center(v),center,.089)
    channel('Right exhaust tunnel',inner,outer,.115)
    channel('Left exhaust tunnel',lambda v:-outer(v),lambda v:-inner(v),.115)

    def tray(x,v):
        px,h,z=face(x,0)
        return px*(1-.045*v),mix(h,.125,v)-.006*sin(pi*v),mix(z,-1.622,v)
    b.grid('Upswept undertray',62,8,lambda u,v:tray(mix(-edge,edge,u),v),'carbon')
    for x in [-.648,-.241,0,.241,.648]:
        # Longitudinal strakes start at the undersurface of the rolled lower flange.
        outline=[]
        for v,drop in [(.04,.002),(.93,.002),(.90,.014),(.36,.034),(.10,.029),(.04,.014)]:
            px,h,z=tray(x,v)
            outline.append((px,h-drop,z))
        rings=[[(px+d,h,z) for px,h,z in outline] for d in [-.004,.004]]
        _rings(b,'Rear diffuser strake edges',rings,'carbon')
        for j,ring in enumerate(rings):
            order=tuple(range(len(ring)))
            b.mesh('Diffuser strake skin',ring,[order if j else order[::-1]],'trim',False)

    for sign in [-1,1]:
        x=sign*.429
        _,h,z=face(x,.47)
        def pipe(r,depth):
            return [(x+r*cos(a*pi/24),h+r*sin(a*pi/24),z+depth+.085*r*sin(a*pi/24))
                    for a in range(48)]
        _rings(b,'Exhaust stainless outer shell',[pipe(.0515,.12),pipe(.050,.010),
                                                  pipe(.0478,.007)],'wheel',True)
        _rings(b,'Thin rolled exhaust lip',[pipe(.050,.010),pipe(.048,.0069),
                                           pipe(.0447,.0075),pipe(.0435,.010)],'alloy',True)
        _rings(b,'Exhaust internal bore',[pipe(.0435,.010),pipe(.041,.093)],'trim',True)
        inner_bore=pipe(.041,.093)
        b.mesh('Dark silencer interior',inner_bore,[tuple(reversed(range(len(inner_bore))))],'grille',False)
        # The low reflector in the bumper has a rising rear edge and a long
        # pointed end on the quarter. Its dark surround lies flush in a shallow recess.
        def reflector(u, v, surround=False):
            s = mix(.566, 1.15, u)
            height = .392 - .035 * u + .009 * sin(pi * u)
            taper = .032 + .968 * sin(pi * u)**.60
            h = height + (v-.5) * (.037 if surround else .027) * taper
            x,_,z = _surface(sign*s, .373)
            angle = atan2(x,-1.29-z)
            return _at_radius(angle,h,sample(angle,h)+(.006 if surround else .009))
        b.grid('Bumper reflector recess', 36, 5, lambda u,v:reflector(u,v,True), 'trim', flip=sign>0)
        b.grid('Bumper side reflector', 36, 5, reflector, 'red', flip=sign>0)

        # This carbon return begins at the back of the wheelhouse. It runs under
        # the blue/white bumper corner and curls up into the rear diffuser mould.
        def chine(u, v):
            s = mix(.47, 1.30, u)
            h0 = mix(.128, .144, ease(.57,1.27,s))
            turn = .022 * sin(pi * ease(.68,1.27,s))
            h1 = mix(.322, .158, ease(.68,1.29,s)) + turn
            p = _skin(sign*s, mix(h0,h1,v), .003 + .011 * sin(pi*v))
            # Tuck the bottom mould back under the painted overhang.
            return p[0] - sign*.016*(1-v), p[1], p[2]+.009*(1-v)
        b.grid('Carbon bumper quarter return', 63, 9, chine, 'carbon', flip=sign>0)
        b.grid('Quarter return curled hem', 63, 3,
               lambda u,v:(lambda p:(p[0]-sign*.023*v, p[1]-.009*v, p[2]+.011*v))(chine(u,0)),
               'trim', flip=sign>0)
        def diffuser_edge(u,v):
            x=mix(.608,edge-.018,u)
            return face(sign*x,.090+.028*v*(sin(pi*u)**.5),-.0019)
        b.grid('Diffuser accent pinstripe', 22, 2, diffuser_edge, 'primary', flip=sign>0)

    # Period-correct square FIA rain light in a dark housing under the number-plate ledge.
    ring=_opening_ring(0,.442,.112,.089,.011)
    def surround(f,d): return [_skin(s*f,.442+(h-.442)*f,d) for s,h in ring]
    _rings(b,'Rain light rubber mount',[surround(1.0,.002),surround(.955,.010),
           surround(.87,.016),surround(.001,.016)],'trim',True)
    for row in range(3):
        for col in range(4):
            p=_skin((col-1.5)*.020,.442+(row-1)*.021,.017)
            b.ellipsoid('Rain light red optic',p,(.0072,.0072,.004),'red',12,6)
    rope = contour_points([(-.299,.382),(-.308,.390),(-.327,.390),(-.342,.376),
                           (-.347,.353),(-.341,.338),(-.328,.334),(-.308,.346),
                           (-.298,.360)],4,True)
    # The webbing hangs in front of the recessed number plate and folds outward
    # over the bumper lip. Only its anchor follows the paint surface normal.
    anchor_z=tail_y(-.314,.385)
    b.ellipsoid('Tow attachment boss',(-.314,.384,anchor_z-.006),(.021,.011,.017),'trim',18,8)
    outer_z=min(tail_y(s,h) for s,h in rope)-.021
    ring=[(s,h,mix(anchor_z-.016,outer_z,ease(.387,.354,h))) for s,h in rope]
    b.tube('Rear red recovery loop',ring,.0075,'red',9,closed=True)


def _foil(x,t,upper=True):
    span=abs(x)/.878
    chord = .318 + .034 * (1-span**2)
    leading = -1.555 - .100 * (1-span**2)
    z = leading - chord*t
    camber = .982 + .005*span**2 + .055*t - .010*sin(pi*t)
    # Rounded nose, diminishing thickness and a small but buildable trailing edge.
    thick=chord*.145*5*(.2969*sqrt(t)-.126*t-.3516*t*t+.2843*t**3-.1015*t**4)
    return (x,camber+(thick if upper else -thick),z)


def _wing(b):
    from body import hatch_y
    for upper in [False,True]:
        def airfoil(u,v):
            # Cosine spacing resolves the small leading-edge radius.
            return _foil(mix(-.878,.878,u),(1-cos(pi*v))/2,upper)
        b.grid('Flax composite wing '+('suction skin' if upper else 'pressure skin'),
               46,32,airfoil,'carbon',flip=not upper)
    def gurney(u,v):
        x,h,z=_foil(mix(-.875,.875,u),1)
        return x,h+.020*v,z-.002*v
    b.grid('Twenty millimetre Gurney',48,2,gurney,'carbon',flip=True)
    b.grid('Wing trailing edge pinstripe',48,2,lambda u,v:(lambda p:(p[0],p[1],p[2]-.0007))(
        gurney(u,.67+.26*v)),'secondary',flip=True)
    for sign in [-1,1]:
        # In broadside the end fence has a high aft corner, a nearly straight
        # lower edge and a swept leading edge rather than a rounded paddle.
        end_points = [(.981,-1.520),(.998,-1.548),(1.021,-1.671),(1.044,-1.806),
                      (1.055,-1.882),(1.047,-1.897),(.987,-1.893),(.922,-1.884),
                      (.901,-1.873),(.897,-1.828),(.897,-1.721),(.904,-1.670),
                      (.925,-1.627),(.957,-1.572)]
        shape=contour_points(end_points,4,True)
        def end(s): return [(sign*s,h,z) for h,z in shape]
        _rings(b,'Wing end fence edge',[end(.875),end(.882)],'trim',flip=sign<0)
        for width,mat in [(.875,'carbon'),(.882,'carbon')]:
            ring=end(width)
            face=list(range(len(ring)))
            if (width>.88)==(sign<0):
                face.reverse()
            b.mesh('Wing end fence '+mat,ring,[tuple(face)],mat,False)
        # Painted slash on the outboard fence leaves the composite visible above it.
        slash = [(.925,-1.701),(.919,-1.760),(.919,-1.823),(.923,-1.854),
                 (.938,-1.859),(.932,-1.825),(.931,-1.756),(.934,-1.692)]
        tip=[(sign*.8828,h,z) for h,z in contour_points(slash,3,True)]
        order=tuple(range(len(tip)))
        b.mesh('Wing end fence painted slash',tip,[order if sign>0 else order[::-1]],'primary',False)
        x=.424*sign
        # Each neck grows out of the tail, passes in front of the foil and returns to a
        # clamp on its upper surface. The lower aerofoil isn't penetrated by the bracket.
        footz = -1.760
        def shoe(d):
            return [(px, hatch_y(px,pz)+d, pz) for px,pz in
                    [(x+.039*cos(2*pi*k/40), footz+.070*sin(2*pi*k/40)) for k in range(40)]]
        mount = shoe(.008)
        b.mesh('Wing plinth top', mount, [tuple(reversed(range(len(mount))))], 'carbon', False)
        _rings(b,'Wing plinth foot',[shoe(-.001),mount],'trim')
        for bolt in [-1,1]:
            z = footz + bolt*.049
            b.ellipsoid('Foot anchor',(x,hatch_y(x,z)+.011,z),(.007,.003,.007),'alloy',12,6)

        root = hatch_y(x, footz)
        _, clamp_h, clamp_z = _foil(x,.19)
        leading_z = _foil(x,0)[2]
        crown = clamp_h+.019
        knots = [(root+.009,footz,.028),(mix(root,crown,.20),footz+.042,.027),
                 (mix(root,crown,.58),leading_z+.006,.021),
                 (crown-.020,leading_z+.024,.017),(crown,leading_z+.013,.015),
                 (crown+.001,leading_z-.021,.013),(clamp_h+.009,clamp_z,.008)]
        spine=contour_points(knots,4)
        for_face=[[],[],[],[]]
        for i,(h,z,half) in enumerate(spine):
            prev=spine[max(0,i-1)]; nxt=spine[min(i+1,len(spine)-1)]
            dh=nxt[0]-prev[0]; dz=nxt[1]-prev[1]; scale=sqrt(dh*dh+dz*dz)
            nh,nz=-dz/scale,dh/scale
            for ring,(dx,d) in zip(for_face,[(-.011,-half),(.011,-half),(.011,half),(-.011,half)]):
                ring.append((x+dx,h+nh*d,z+nz*d))
        n=len(spine)
        for j in range(4):
            r1=for_face[j]
            r2=for_face[(j+1)%4]
            b.mesh('Swan-neck swept arm',r1+r2,[(k,k+1,n+k+1,n+k) for k in range(n-1)],'trim')
        b.ellipsoid('Wing top mounting shoe',(x,clamp_h+.003,clamp_z),(.024,.007,.027),'carbon',22,8)
        b.ellipsoid('Wing retaining bolt',(x,clamp_h+.009,clamp_z),(.007,.003,.007),'alloy',12,6)
    x,h,z=_foil(0,.54)
    b.text('Rear wing marque','P O R S C H E',(x,h+.003,z),.057,'paint',
           horizontal=(-1,0,0),vertical=(0,-.16,1))


def build_tail(b):
    sample = _paint_sections(b)
    _bridge_and_badges(b)
    for sign in [-1,1]:
        _lens(b, sign, sample)
    _underbody(b, sample)
    _wing(b)
