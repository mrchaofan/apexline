"""Outer panels of the 982 GT4 RS Clubsport, in game coordinates (x, height, z)."""
from bisect import bisect_right
from math import cos, exp, pi, sin, sqrt

REAR = -2.149
FRONT = 2.267
BACK_GLASS_FOOT = -1.935
COWL = 1.028


def mix(a, b, t):
    return a + (b - a) * t


def unit(t):
    return min(1., max(0., t))


def ease(a, b, t):
    t = unit((t-a)/(b-a))
    return t*t*(3-2*t)


def profile(knots):
    """Shape-preserving Hermite interpolant for the longitudinal styling rails."""
    xs, ys = zip(*knots)
    secants = [(ys[i+1]-ys[i])/(xs[i+1]-xs[i]) for i in range(len(xs)-1)]
    slopes = [secants[0]]
    for a, b in zip(secants, secants[1:]):
        slopes.append(2*a*b/(a+b) if a*b > 0 else 0.)
    slopes.append(secants[-1])

    def at(x):
        if x <= xs[0]:
            return ys[0]
        if x >= xs[-1]:
            return ys[-1]
        i = bisect_right(xs, x)-1
        a, b = xs[i:i+2]
        span = b-a
        t = (x-a)/span
        s = 1-t
        return (ys[i]*s*s*(1+2*t) + ys[i+1]*t*t*(3-2*t)
                + span*t*s*(slopes[i]*s - slopes[i+1]*t))
    return at


# Centreline crown, outer fender crown, upper flank roll and maximum half-width.
# Stations are longitudinal drawing coordinates; both bumpers wrap around in plan.
# Rear rails are traced against both Porsche Motorsport side views of the RS
# Clubsport (studio Side_R_24109 and track gallery frame 6), aligned at the hubs.
# https://racing.porsche.com/en-US/cars/718-cayman-gt4-rs-clubsport
width = profile([(REAR,.831),(-1.91,.850),(-1.69,.879),(-1.44,.901),(-1.28,.905),(-1.06,.901),
                 (-.69,.855),(-.35,.835),(.17,.832),(.61,.849),
                 (1.10,.889),(1.42,.899),(1.67,.886),(1.97,.855),(FRONT,.823)])
spine = profile([(REAR,.824),(-1.995,.824),(-1.84,.820),(-1.62,.824),(-1.16,.792),
                 (-.43,.740),(.34,.731),(.78,.728),(1.04,.697),
                 (1.36,.645),(1.72,.591),(1.98,.556),(2.115,.531),(FRONT,.501)])
fender = profile([(REAR,.755),(-1.92,.786),(-1.68,.839),(-1.42,.869),(-1.18,.871),
                  (-.91,.848),(-.62,.806),(-.10,.758),(.45,.72),
                  (.79,.753),(1.12,.812),(1.35,.828),(1.54,.814),
                  (1.73,.775),(1.91,.702),(2.08,.607),(FRONT,.501)])
roll = profile([(REAR,.070),(-1.63,.105),(-1.32,.086),(-.5,.043),(.48,.043),
                (1.28,.076),(1.78,.069),(FRONT,.045)])

def deck_height(z, u):
    u = min(abs(u), 1.)
    crown = mix(spine(z), fender(z), ease(.20,.84,u))
    t = unit((u-.81)/.19)
    return crown - roll(z)*(1-sqrt(max(0,1-t*t)))


def side_x(h, z):
    """Positive flank X on the unwrapped longitudinal station (door area is unwarped)."""
    top = deck_height(z,1)
    t = unit((h-.16)/max(.10,top-.16))
    sill = mix(.040,.067,exp(-(z/.87)**4))
    sweep = .039 * exp(-((z+.12)/.72)**4) * sin(pi*t)**1.6
    # The intake is let into the most recessed part of the door scallop.
    scoop = .086*exp(-((z+.685)/.35)**2-((h-.515)/.147)**2)
    scoop *= 1-ease(top-.095,top,h)
    # The door's lower skin rolls out below the intake and falls back into the sill.
    crease_h = .399-.082*ease(-.30,-.78,z)
    swage = .014*exp(-((z+.12)/.66)**4-((h-crease_h)/.048)**2)
    return width(z) - sill*(1-t)**2 - sweep - scoop + swage


def bumper_wrap(u):
    """Broad face with almost longitudinal tangent at the return into the quarter panel."""
    return 1-sqrt(max(0,1-min(abs(u),1.)**2.9))


def tail_max_x(h):
    return side_x(h,REAR)


# The dark lower lip projects furthest aft. Above it the painted bumper rolls
# out below the light, then steps in under the ducktail at lens height.
rear_belly = profile([(.12,.158),(.17,.122),(.235,.073),(.29,.022),
                      (.328,-.007),(.352,.001),(.390,.034),(.445,.040),
                      (.51,.040),(.57,.043),(.613,.045),(.648,.054),
                      (.665,.076),(.696,.130),(.738,.111),(.775,.084),(.83,.066)])


def valance_h(x):
    return .164+.163*(1-ease(.55,.81,abs(x)))


def tail_y(x,h):
    u = abs(x)/tail_max_x(h)
    top = deck_height(REAR,abs(x)/width(REAR))
    fillet = unit((h-(top-.057))/.057)
    shoulder = mix(.038,.020,ease(.79,1,u))*(1-sqrt(max(0,1-fillet*fillet)))
    # Rounded trapezoidal plate recess below the lamps: wider at the bottom.
    plate_width = mix(.407,.322,ease(.34,.565,h))
    plate = .049*(1-ease(plate_width-.055,plate_width+.045,abs(x)))
    plate *= ease(.314,.357,h)*(1-ease(.552,.597,h))
    # Draw the barrel of the bumper around the haunch. This correction vanishes
    # at the centre of the car and is evaluated by the lamps and valance too.
    corner = mix(.213,.302,ease(.22,.65,h))*bumper_wrap(u)
    corner += .043 * ease(.28,.88,u) * ease(.28,.55,h)
    corner += .053 * ease(.23,.74,u) * (1-ease(.36,.445,h))
    return REAR + corner + rear_belly(h) + shoulder + plate


def nose_z(x,h):
    u = abs(x)/side_x(h,FRONT)
    top=deck_height(FRONT,abs(x)/width(FRONT))
    turn=unit((h-(top-.062))/.062)
    fillet=mix(.081,.019,ease(.73,1,u))*(1-sqrt(max(0,1-turn*turn)))
    return FRONT - .299*bumper_wrap(u) - .047*ease(.31,.17,h) - fillet


def warped(x,h,z):
    # At lens height the top of the wheel opening ends well before the sill's
    # cut line. Sweeping the high shoulder over that longer span lets the ribs
    # return in order from the rear face to the wheel arch.
    rear_start = -1.655 + .256 * ease(.48,.749,h)
    if z < rear_start:
        t = unit((z-rear_start)/(REAR-rear_start))
        x_at_cap = x * tail_max_x(h) / side_x(h,z)
        z += t*t/(.19+.81*t) * (tail_y(x_at_cap,h)-REAR)
    elif z > 1.652:
        end,start,end_face = FRONT,1.652,nose_z
        t=unit((z-start)/(end-start))
        blend=t*t/(.19+.81*t)
        # Sweep the cap's section along the local shoulder. Looking up the same
        # absolute height would project the rolled lip sideways as a sharp crease.
        lateral=unit(abs(x)/width(z))
        local_top=deck_height(z,lateral)
        end_top=deck_height(end,lateral)
        eh=h+(end_top-local_top)*unit((h-.137)/(local_top-.137))
        ex=x/side_x(h,z)*side_x(eh,end)
        z+=blend*(end_face(ex,eh)-end)
    return (x,h,z)


def deck_point(x,z,lift=0):
    h = deck_height(z, x/width(z))
    xx, hh, zz = warped(x,h,z)
    return (xx,hh+lift,zz)


def deck_y(x,z):
    """Top height at physical (unwarped world) x,z. Used for wing mount footprints."""
    a,c = REAR,FRONT
    for _ in range(25):
        b = .5*(a+c)
        if deck_point(x,b)[2] < z:
            a = b
        else:
            c = b
    return deck_height(.5*(a+c), x/width(.5*(a+c)))


def contour_points(nodes, steps=5, closed=False):
    """Interpolating cubic for small rounded cut lines in the panel's parameter plane."""
    n = len(nodes)
    def at(i):
        return nodes[i%n] if closed else nodes[max(0,min(n-1,i))]
    result = []
    for j in range(n if closed else n-1):
        a,b,c,d = [at(i) for i in range(j-1,j+3)]
        for k in range(steps):
            t = k/steps
            result.append(tuple(.5*((2*bb)+(-aa+cc)*t+(2*aa-5*bb+4*cc-dd)*t*t
                                     +(-aa+3*bb-3*cc+dd)*t*t*t)
                                for aa,bb,cc,dd in zip(a,b,c,d)))
    if not closed:
        result.append(nodes[-1])
    return result


def line(b,name,points,r,mat,closed=False,sides=7):
    b.tube(name,points,r,mat,sides=sides,closed=closed)


def curve_line(b,name,nodes,on_surface,r,mat,closed=False,steps=4):
    line(b,name,[on_surface(*p) for p in contour_points(nodes,steps,closed)],r,mat,closed)


def skin_patch(b,name,nodes,on_surface,mat,reverse=False):
    """Small fitted panel with curved boundary, sampled in local surface coordinates."""
    ring = contour_points(nodes,4,True)
    cx = sum(p[0] for p in ring)/len(ring)
    cy = sum(p[1] for p in ring)/len(ring)
    vs = [on_surface(cx,cy)]
    faces = []
    for k in range(1,6):
        start = len(vs)
        for i,(x,y) in enumerate(ring):
            vs.append(on_surface(mix(cx,x,k/5),mix(cy,y,k/5)))
            j=(i+1)%len(ring)
            if k==1:
                face=(0,start+i,start+j)
            else:
                face=(start-len(ring)+i,start+i,start+j,start-len(ring)+j)
            faces.append(face[::-1] if reverse else face)
    b.mesh(name,vs,faces,mat)


def arch_floor(z):
    az,r,c = (-1.238,.370,.341) if z<0 else (1.238,.355,.325)
    d = abs(z-az)
    if d < r:
        return c+sqrt(max(0,r*r-d*d))
    sill = .172-.008*ease(-1.68,REAR,z)-.035*ease(1.68,FRONT,z)
    return mix(c,sill,ease(r,r+.045,d))


def side_point(sign,h,z,lift=0):
    return warped(sign*(side_x(h,z)+lift),h,z)


def station_list(low,high):
    stations={low,high}
    base = [mix(REAR,FRONT,i/108) for i in range(109)]
    for z,r in [(-1.238,.370),(1.238,.355)]:
        base.extend(z+r*cos(pi*i/38) for i in range(39))
        base.extend([z-r-.045,z+r+.045])
    return sorted(stations | {v for v in base if low<v<high})


def check_rear_loft():
    # The lamp and wing shoes assume a single surface at each query. A folded
    # rail can look fine in silhouette while the paint cuts through a lamp.
    stations = [mix(REAR,-1.26,i/120) for i in range(121)]
    for i in range(65):
        fraction = i/64
        h = mix(.15,.83,fraction)
        flank = [side_point(1,h,z)[2] for z in stations]
        crown = [deck_point(fraction*width(z),z)[2] for z in stations]
        for rail in (flank,crown):
            if any(a >= b for a,b in zip(rail,rail[1:])):
                raise ValueError(f'Rear body loft folds at section {fraction:.3f}')


def body_shell(b):
    # Broad shoulders meet the fastback greenhouse on a common lower window rail.
    # The arch openings extend through the flank to a dark inner wheelhouse.
    for sign in [-1,1]:
        for start,end,under_glass in [(REAR,BACK_GLASS_FOOT,False),
                                        (BACK_GLASS_FOOT,COWL,True),(COWL,FRONT,False)]:
            zs=station_list(start,end)
            def crown(u,v):
                z=zs[round(v*(len(zs)-1))]
                x=mix(cabin_width(z) if under_glass else 0.,width(z),sin(.5*pi*u))
                return deck_point(sign*x,z)
            b.grid('Quarter and hood skin',44 if start==REAR else 26,len(zs)-1,crown,'paint',flip=sign>0)

        zs=station_list(REAR,FRONT)
        def flank(u,v):
            z=zs[round(v*(len(zs)-1))]
            level=sin(.5*pi*u)
            if z>1.79:
                row=min(int(u*3),2)
                k=u*3-row
                bands=(.137,intake_floor(1),intake_ceiling(1),deck_height(FRONT,1))
                target=mix(bands[row],bands[row+1],sin(.5*pi*k) if row==2 else k)
                front_level=(target-bands[0])/(bands[-1]-bands[0])
                level=mix(level,front_level,ease(1.79,FRONT,z))
            h=mix(arch_floor(z),deck_height(z,1),level)
            return side_point(sign,h,z)
        b.grid('Drawn main bodyside',24,len(zs)-1,flank,'paint',flip=sign<0)

        for az,r,c in [(-1.238,.370,.341),(1.238,.355,.325)]:
            def arch(t,v,lift=0):
                h=c+r*sin(pi*t)
                z=az+r*cos(pi*t)
                return warped(sign*mix(.587,side_x(h,z)+lift,v),h,z)
            b.grid('Return inside wheelhouse',46,2,arch,'trim',flip=sign<0)
            line(b,'Flared wheel arch hem',[arch(i/56,1,.001) for i in range(57)],.006,'paint')

            for end in [-1,1]:
                def liner(u,v):
                    z=az+end*(r+.045*u)
                    h=arch_floor(z)
                    return warped(sign*mix(.575,side_x(h,z),v),h,z)
                b.grid('Wheelhouse lower returns',9,3,liner,'trim',flip=(sign*end)>0)

        def rocker(u,v):
            z=mix(-.831,.837,v)
            x,h=[(side_x(.183,z)-.013,.183),(width(z)+.010,.151),
                 (width(z)+.018,.117),(width(z)-.095,.123)][round(u*3)]
            t=abs(2*v-1)
            return (sign*x,h+.016*t**4,z)
        b.grid('Extended composite rocker',3,40,rocker,'carbon',flip=sign>0)
        for end in (0,1):
            b.mesh('Rocker moulded end',[rocker(i/3,end) for i in range(4)],
                   [(0,1,2,3) if (sign>0)==bool(end) else (3,2,1,0)],'carbon',False)
        b.grid('Sill accent edge',2,32,
               lambda u,v:(sign*(width(mix(-.796,.81,v))+.017),.127+.012*u+.008*(2*v-1)**4,
                           mix(-.796,.81,v)),'primary',flip=sign<0)

    for sign in [-1,1]:
        def back(u,v):
            u=sin(.5*pi*u)
            bottom=valance_h(u*side_x(.28,REAR))
            bottom=valance_h(u*side_x(bottom,REAR))
            h=mix(bottom,deck_height(REAR,u),sin(.5*pi*v))
            x=sign*u*side_x(h,REAR)
            return x,h,tail_y(x,h)
        b.grid('Single swept rear bumper skin',44,24,back,'paint',flip=sign>0)


# Broad Porsche roof with rolled cant rails, longitudinally swept A and C pillars.
cabin_width = profile([(BACK_GLASS_FOOT,.521),(-1.67,.600),(-1.32,.667),(-.89,.712),
                       (-.34,.724),(.17,.727),(.59,.710),(COWL,.641)])
roofline = profile([(BACK_GLASS_FOOT,.824),(-1.80,.856),(-1.62,.908),
                   (-1.42,.976),(-1.22,1.051),(-.99,1.124),(-.76,1.180),
                   (-.53,1.217),(-.31,1.235),(-.13,1.238),(.035,1.234),
                   (.18,1.219),(.33,1.181),(.54,1.075),
                   (.78,.908),(COWL,.697)])
roof_drop = profile([(0,0),(.35,.011),(.53,.032),(.635,.064),(.72,.122),
                     (.78,.207),(.84,.356),(.92,.655),(1,1)])
window_belt = profile([(BACK_GLASS_FOOT,.943),(-.82,.954),(-.52,.961),(.1,.952),
                       (.60,.944),(COWL,.963)])


def roof_point(q,z,lift=0):
    w=cabin_width(z)
    base=deck_height(z,w/width(z))
    x=q*w
    floor=deck_height(z,abs(x)/width(z))
    loft=mix(roofline(z),base,roof_drop(abs(q)))
    # Fade the last millimetres of glass and scuttle into the actual curved
    # hood/hatch profile across the full width of each transverse join.
    blend=ease(BACK_GLASS_FOOT,BACK_GLASS_FOOT+.080,z)*ease(COWL,COWL-.17,z)
    h=mix(floor,max(floor,loft),blend)
    px,ph,pz=warped(x,h,z)
    return (px,ph+lift,pz)


def hatch_y(x, z):
    """Outer surface in world coordinates beneath a rear wing mounting shoe."""
    a, c = BACK_GLASS_FOOT, -.80
    def surface(station):
        if abs(x) >= cabin_width(station):
            return deck_point(x, station)
        return roof_point(x / cabin_width(station), station)
    if z < surface(a)[2]:
        return deck_y(x, z)
    for _ in range(24):
        m = (a + c) / 2
        if surface(m)[2] < z:
            a = m
        else:
            c = m
    return surface((a + c) / 2)[1]


def glazing(b):
    # Screens and painted pillars partition one loft. Adjacent boundaries are shared.
    join=.751
    const=lambda z:lambda q:z
    rear_base=lambda q:-1.775+.160*(q/join)**2
    rear_brow=lambda q:-.686-.063*(q/join)**2
    front_brow=lambda q:.277-.066*(q/join)**2
    front_base=lambda q:.979-.118*(q/join)**2
    def pane(name,a,d,low,high,mat):
        b.grid(name,24,24,
               lambda u,v:roof_point(mix(low,high,u),mix(a(mix(low,high,u)),d(mix(low,high,u)),v)),
               mat,flip=low<high)

    for name,a,d,mat in [
        ('Hatch surround',const(BACK_GLASS_FOOT),rear_base,'paint'),
        ('Rear hatch glass',rear_base,rear_brow,'glass'),('Roof',rear_brow,front_brow,'paint'),
        ('Windscreen',front_brow,front_base,'glass'),('Scuttle',front_base,const(COWL),'paint')]:
        pane(name,a,d,-join,join,mat)
    for edge in [rear_base,rear_brow,front_brow,front_base]:
        line(b,'Bonded screen seal',[roof_point(q,edge(q),.0016) for q in
             [mix(-join,join,i/36) for i in range(37)]],.009,'trim')

    # A broad painted C pillar carries the fastback into the rear shoulder. The
    # side opening has a rounded trailing corner and a raised lower window rail.
    # The glass, the intake insert and its surround tile the same underlying loft.
    upper = profile([(BACK_GLASS_FOOT,.784),(-.90,.787),(-.46,.771),(.20,.765),(COWL,.774)])
    quarter = profile([(0.,-.829),(.22,-.916),(.39,-.945),(.50,-.941),
                       (.69,-.883),(.87,-.779),(1.,-.606)])
    bpost = lambda t: mix(-.528,-.477,t)
    apost = lambda t: mix(.212,.720,t)
    bays = [('Rear roof sail',const(BACK_GLASS_FOOT),quarter,'paint'),
            ('Engine quarter intake panel',quarter,bpost,'trim'),
            ('Door glazing',bpost,apost,'glass'),('A pillar',apost,const(COWL),'paint')]
    for sign in (-1,1):
        def window_point(t,z,lift=0):
            q = sign*mix(upper(z),window_belt(z),t)
            x,h,z = roof_point(q,z)
            return x+sign*.79*lift,h+.61*lift,z

        def scoop_point(t,v,lift=0):
            x,h,z = window_point(t,mix(quarter(t),bpost(t),v),lift)
            depth = .054*(sin(pi*t)*sin(pi*v))**2
            return x-sign*depth,h,z

        for name,start,end,material in bays:
            sheet = scoop_point if start is quarter else lambda t,v:window_point(t,mix(start(t),end(t),v))
            b.grid(name,22,30,sheet,material,flip=sign>0)
            for top in (True,False):
                row = 0 if top else 1
                def painted_rail(u,v):
                    z = mix(start(row),end(row),v)
                    q = mix(join,upper(z),u) if top else mix(window_belt(z),1.,u)
                    return roof_point(sign*q,z)
                b.grid('Painted cant rail' if top else 'Upper door and shoulder',6,30,
                       painted_rail,'paint',flip=sign>0)
        for edge,r in [(quarter,.008),(bpost,.010),(apost,.010)]:
            line(b,'Side window moulding',[window_point(i/32,edge(i/32),.002) for i in range(33)],r,'trim')
        for row in (0,1):
            line(b,'Window weatherstrip',[window_point(row,mix(quarter(row),apost(row),i/46),.003)
                                         for i in range(47)],.006,'trim')

        def inlet(s,t):
            return scoop_point(t,s,.0025)
        throat=[(.15,.38),(.19,.23),(.35,.18),(.61,.26),(.64,.42),
                (.49,.62),(.29,.76),(.16,.66)]
        skin_patch(b,'Quarter scoop throat',throat,inlet,'grille',reverse=sign>0)

    wiper=[(-.235,.948),(-.115,.861),(.105,.749),(.352,.660)]
    curve_line(b,'Single racing wiper arm',wiper,lambda q,z:roof_point(q,z,.024),.009,'trim')
    curve_line(b,'Wiper blade',[(.16,.750),(.30,.684),(.49,.592)],
               lambda q,z:roof_point(q,z,.024),.010,'trim')
    hatch=[(-.31,-.406),(-.333,-.37),(-.33,.06),(-.295,.102),
           (.295,.102),(.33,.06),(.333,-.37),(.31,-.406)]
    curve_line(b,'Roof escape hatch',hatch,lambda x,z:roof_point(x/cabin_width(z),z,.003),
               .0027,'seam',True)


def side_panels(b):
    for s in [-1,1]:
        def on(h,z,lift=.004):
            return side_point(s,h,z,lift)
        # The rear door cut turns into the forward-facing inlet. A painted
        # fairing rolls back into the quarter, leaving a slim, deep opening.
        cut=[(deck_height(.753,1),.753),(.670,.744),(.500,.692),(.331,.603),(.266,.524),
             (.248,.396),(.245,-.263),(.270,-.350),(.339,-.405),(.478,-.491),
             (.588,-.548),(.647,-.563),(.696,-.537),(deck_height(-.494,1),-.494)]
        def joint(glass_z,door_z):
            points=[]
            for i in range(11):
                t=i/10
                z=mix(glass_z,door_z,.6*t)
                points.append(roof_point(s*mix(window_belt(z),1.,t),z,.0024))
            for i in range(1,13):
                t=i/12
                z=mix(glass_z,door_z,.6+.4*t)
                points.append(deck_point(s*mix(cabin_width(z),width(z),t),z,.0024))
            return points
        middle=[on(h,z,.0028) for h,z in contour_points(cut)]
        line(b,'Door shut line',joint(.720,.753)[:-1]+middle+joint(-.477,-.494)[-2::-1],.0027,'seam')
        handle=[(.659,-.443),(.666,-.421),(.667,-.313),(.666,-.284)]
        curve_line(b,'Door handle recess',handle,lambda h,z:on(h,z,.005),.013,'trim')
        curve_line(b,'Body colour door handle',handle,lambda h,z:on(h+.003,z,.013),.008,'paint')
        def mouth(v):
            return .313+.345*v, -.394-.181*v+.007*sin(2*pi*v)
        def fairing(u,v):
            h,z=mouth(v)
            fullness=sin(pi*v)**.65
            width=.009+.185*fullness+.045*v
            lift=.001+.038*fullness*(1-u)**2
            return on(h+.010*fullness*sin(pi*u),z-width*u,lift)
        def slot(u,v):
            h,z=mouth(v)
            fullness=sin(pi*v)**.65
            return on(h,z+(.002+.041*fullness)*u,.002+.034*fullness*(1-u)**3)
        b.grid('Quarter inlet painted fairing',14,34,fairing,'paint',flip=s<0)
        b.grid('Forward opening beneath the quarter fairing',7,34,slot,'grille',flip=s>0)
        line(b,'Rolled intake leading edge',[fairing(0,i/40) for i in range(41)],.0038,'paint')
        line(b,'Inlet fairing joint',[fairing(u,1) for u in (0,.5,1)]+
             [fairing(1,1-i/40) for i in range(1,41)],.0018,'seam')

        stem=[(s*.689,.733,.476),(s*.724,.763,.483),(s*.784,.799,.485),
              (s*.828,.808,.498),(s*.867,.805,.51)]
        line(b,'Cast mirror stalk',stem,.021,'trim')
        # Blunt leading edge and flat, rear-facing reflecting plane within the coloured cap.
        def mirror(u,v):
            a=2*pi*u
            w=sin(.5*pi*v)**.82
            return (s*(.900+.101*w*cos(a)),.834+.052*w*sin(a),
                    .585-.135*v+.010*cos(a)*v)
        b.grid('Painted mirror cap',34,15,mirror,'primary',flip=s>0)
        b.ellipsoid('Door mirror glass',(s*.900,.834,.458),(.083,.037,.012),'alloy',28,12)


intake_floor = profile([ (0,.164),(.38,.166),(.511,.211),(.60,.225),
                       (.68,.218),(.83,.214),(.939,.245),(1,.260) ])
intake_ceiling = profile([ (0,.314),(.35,.322),(.511,.344),(.60,.359),
                    (.68,.395),(.84,.408),(.939,.380),(1,.355) ])



def fascia(b):
    sections=[(0,.512,True),(.512,.600,False),(.600,.939,True),(.939,1,False)]
    for s in [-1,1]:
        def front(u,h,depth=0):
            x=s*u*side_x(h,FRONT)
            return x*(1-.033*depth/.075),h,nose_z(x,h)-depth

        def intake_edge(u,row,k,depth=0):
            low,high=intake_floor(u),intake_ceiling(u)
            bands=[.137,low,high,deck_height(FRONT,u)]
            return front(u,mix(bands[row],bands[row+1],sin(.5*pi*k) if row==2 else k),depth)
        for start,end,opening in sections:
            for row in [0,1,2]:
                if row==1 and opening:
                    continue
                b.grid('Nose painted fascia',max(4,round((end-start)*55)),8,
                       lambda u,v:intake_edge(mix(start,end,u),row,v),'paint',flip=s<0)
            if not opening:
                continue
            # Physical opening with a return on each edge and a recessed grille.
            d=.074 if start==0 else .067
            for v in [0,1]:
                b.grid('Radiator aperture return',22,5,
                       lambda u,k:intake_edge(mix(start,end,u),1,v,d*k),'carbon',flip=(s>0)!=(v==0))
            for u in ([end] if start==0 else [start,end]):
                b.grid('Radiator aperture jamb',5,11,
                       lambda k,v:intake_edge(u,1,v,d*k),'trim',flip=(s>0)==(u==end))
            b.grid('Recessed radiator core',24,12,
                   lambda u,v:intake_edge(mix(start,end,u),1,v,d),'grille',flip=s<0)
            # Each row of fins is one continuous tapered rib; realistic density at game scale.
            for i in range(1,10):
                v=i/10
                b.grid('Radiator core fins',18,1,
                       lambda u,k:intake_edge(mix(start+.006,end-.006,u),1,v+.012*k,d-.003),
                       'wheel',flip=s<0)
            if start!=0:
                for v in [.28,.61]:
                    points=[intake_edge(mix(start+.005,end-.006,i/27),1,v,.022)
                            for i in range(28)]
                    line(b,'Side radiator blades',points,.010,'trim')

        # The centre lip is lower than the cheeks. The splitter follows the complete nose.
        def splitter(u,v):
            x=s*.855*u
            h=.115+.021*ease(.46,.72,u)+.007*ease(.88,1,u)
            z=nose_z(x*.958,h)+.058+.014*(1-u)
            rim=[(x,h+.022,z-.105),(x,h+.008,z),(x,h-.006,z-.002),
                 (x*.96,h-.008,z-.155)][round(v*3)]
            return rim
        b.grid('Swept front splitter',58,3,splitter,'carbon',flip=s>0)
        line(b,'Splitter accent',[splitter(mix(.017,.967,i/42),1/3) for i in range(43)],.0045,'primary')
        # Continue the mould from the bumper corner up to the leading edge of
        # the wheelhouse. The horizontal flange tapers until it meets the arch.
        def corner(u,v):
            row=round(u*3)
            x,h,z=splitter(1,u)
            ze=(1.652,1.624,1.624,1.652)[row]
            he=(.174,.165,.145,.144)[row]
            xe=(.807,.854,.851,.771)[row]
            return (s*mix(abs(x),xe,v)+s*.012*sin(pi*v),mix(h,he,v),
                    mix(z,ze,v))
        b.grid('Front spoiler side returns',3,20,corner,'carbon',flip=s<0)
        b.mesh('Splitter side cap',[corner(i/3,1) for i in range(4)],
               [(3,2,1,0) if s>0 else (0,1,2,3)],'carbon',False)
        # Inner undershield has a continuous joint onto both return flanges.
        b.grid('Front undertray',8,12,
               lambda u,v:(s*mix(0,.79,u),.134+.009*(1-v),mix(1.634,2.141-.184*u*u,v)),
               'trim',flip=s<0)

    # Soft towing loop on a recessed eye, just above the upper lip.
    x=.389
    z=nose_z(x,.388)
    points=[(x-.019,.385,z+.006),(x-.022,.371,z+.029),(x-.028,.339,z+.047),
            (x-.003,.323,z+.048),(x+.016,.334,z+.045),(x+.015,.362,z+.024),(x+.014,.383,z+.006)]
    line(b,'Red front tow loop',points,.008,'red')


def lamp_cluster(b,s):
    # Elongated fender-mounted cover. All lenses follow the local pitch and roll
    # of the fender, including the compound curve at the tip of the nose.
    outline=[(.564,2.016),(.531,1.955),(.542,1.846),(.594,1.704),
             (.684,1.566),(.741,1.526),(.788,1.571),(.807,1.686),
             (.790,1.824),(.739,1.966),(.664,2.034),(.597,2.040)]
    def mapped(x,z,lift=.005):
        return deck_point(s*x,z,lift)
    # Triangles facing upwards in deck coordinates require clockwise winding.
    # This contour travels clockwise in z/x view (positive signed area in x/z).
    skin_patch(b,'Headlamp black lens seal',outline,lambda x,z:mapped(x,z,.006),'grille',reverse=s>0)
    cx,cz=.666,1.798
    inner=[(mix(cx,x,.91),mix(cz,z,.934)) for x,z in outline]
    skin_patch(b,'Smoke-chrome headlamp housing',inner,lambda x,z:mapped(x,z,.010),'trim',reverse=s>0)
    curve_line(b,'Headlamp lens edge',inner,lambda x,z:mapped(x,z,.013),.0045,'alloy',True)

    px,pz=.664,1.857
    disk=[(px+.051*cos(2*pi*i/30),pz+.083*sin(2*pi*i/30)) for i in range(30)]
    skin_patch(b,'Projector bowl',disk,lambda x,z:mapped(x,z,.014),'alloy',reverse=s>0)
    pupil=[(px+.037*cos(2*pi*i/24),pz+.058*sin(2*pi*i/24)) for i in range(24)]
    skin_patch(b,'Projector optic',pupil,lambda x,z:mapped(x,z,.016),'optic',reverse=s>0)
    glint=[(px+.020*cos(2*pi*i/18),pz+.035*sin(2*pi*i/18)) for i in range(18)]
    skin_patch(b,'Projector lens reflection',glint,lambda x,z:mapped(x,z,.018),'glass',reverse=s>0)
    for x,z in [(.603,1.889),(.719,1.901),(.618,1.763),(.744,1.75)]:
        curve_line(b,'Four point daylight guide',[(x-.012,z+.012),(x-.007,z+.007),(x+.010,z-.012)],
                   lambda a,c:mapped(a,c,.020),.008,'headlight',steps=3)
    # One faceted reflector along the outer edge and a convex clear polycarbonate cover.
    curve_line(b,'Outer headlight reflector',[(.752,1.667),(.758,1.724),(.747,1.797),(.729,1.828)],
               lambda x,z:mapped(x,z,.018),.005,'alloy')
    def cover(x,z):
        d=((x-cx)/.15)**2+((z-cz)/.255)**2
        return mapped(x,z,.022+.019*max(0,1-d))
    skin_patch(b,'Formed headlight lens cover',inner,cover,'headlamp_cover',reverse=s>0)


def front_panels(b):
    hood=[(.486,1.015),(.525,1.122),(.553,1.373),(.543,1.617),
          (.505,1.885),(.455,2.053),(.368,2.086),(.14,2.103),(0,2.103)]
    for s in [-1,1]:
        curve_line(b,'Bonnet panel gap',hood,lambda x,z:deck_point(s*x,z,.004),.0033,'seam')
        lamp_cluster(b,s)
        # Two NACA brake cooling ducts, narrow upstream and wide at their throat.
        duct=[(.266,1.790),(.255,1.744),(.245,1.664),(.211,1.574),
              (.204,1.541),(.327,1.523),(.333,1.547),(.304,1.640),(.291,1.742),(.282,1.788)]
        skin_patch(b,'NACA hood brake duct',duct,lambda x,z:deck_point(s*x,z,.0055),'grille',reverse=s>0)
        curve_line(b,'NACA duct throat',[(.207,1.542),(.253,1.535),(.322,1.532)],
                   lambda x,z:deck_point(s*x,z,.011),.009,'carbon')
        vent=[(.693,1.401),(.703,1.463),(.760,1.483),(.784,1.452),
              (.785,1.168),(.755,1.125),(.708,1.16)]
        skin_patch(b,'Front wheelhouse vent',vent,lambda x,z:deck_point(s*x,z,.007),'grille',reverse=s<0)
        for k in range(6):
            z=1.167+.049*k
            curve_line(b,'Louvred arch extraction blade',[(.704,z+.017),(.739,z+.007),(.779,z-.005)],
                       lambda x,c:deck_point(s*x,c,.013),.0064,'carbon',steps=3)
        # Cap on each of the bonnet's quick-release pins.
        x,z=.466,1.255
        ring=[(x+.025*cos(2*pi*i/20),z+.040*sin(2*pi*i/20)) for i in range(20)]
        skin_patch(b,'Bonnet pin housing',ring,lambda x,z:deck_point(s*x,z,.005),'trim',reverse=s>0)
        curve_line(b,'Flush bonnet latch',[(x-.007,z+.018),(x,z),(x+.009,z-.019)],
                   lambda x,z:deck_point(s*x,z,.010),.003,'alloy')

    badge=[(-.025,2.009),(-.025,2.053),(0,2.076),(.025,2.053),(.025,2.009),(0,2.002)]
    skin_patch(b,'Porsche crest surround',badge,lambda x,z:deck_point(x,z,.007),'secondary')
    for s in [-1,1]:
        curve_line(b,'Crest enamel stripes',[(s*.005,2.025),(s*.02,2.025)],
                   lambda x,z:deck_point(x,z,.009),.0027,'red')
        curve_line(b,'Crest black enamel',[(s*.005,2.041),(s*.02,2.041)],
                   lambda x,z:deck_point(x,z,.009),.0027,'trim')


def windscreen_banner(b):
    # Conform each glyph to the compound-curved upper band, at all lateral positions.
    join=.748
    def header(q):
        return .277-.066*(q/.751)**2
    b.grid('Windscreen sun strip',38,4,
           lambda u,v:roof_point(mix(-join,join,u),header(mix(-join,join,u))+.098*v,.0035),
           'ink',flip=True)
    for i,c in enumerate('PORSCHE'):
        q=(i-3)*.138
        z=header(q)+.051
        # Unwrap letters in a tangent plane, then fit every outline vertex back to the glass.
        text=b.text('Windscreen Porsche '+c,c,(0,0,0),.046,'paint')
        vertices=text.data.vertices
        radius=max(abs(v.co.x) for v in vertices) or 1
        for vertex in vertices:
            x=vertex.co.x/radius*.037
            y=vertex.co.z
            qv=q+x/cabin_width(z)
            gz=header(qv)+.051-y*1.72
            gx,gh,gz=roof_point(qv,gz,.0063)
            vertex.co=(gx,-gz,gh)
        text.data.update()


def build_body(b):
    check_rear_loft()
    body_shell(b)
    glazing(b)
    side_panels(b)
    fascia(b)
    front_panels(b)
    windscreen_banner(b)
