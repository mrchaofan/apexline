"""18-inch centre-lock wheels, cockpit and door numbers for the 982 Clubsport."""
from math import cos, pi, sin


def revolve(b, name, profile, side, material, steps=56):
    # Axial distances run from the hub towards the outside face of the wheel.
    vertices = [(side * axial, radius * cos(2 * pi * j / steps), radius * sin(2 * pi * j / steps))
                for axial, radius in profile for j in range(steps)]
    faces = []
    for i in range(len(profile) - 1):
        for j in range(steps):
            k = (j + 1) % steps
            face = (i * steps + j, i * steps + k, (i + 1) * steps + k, (i + 1) * steps + j)
            faces.append(face if side > 0 else face[::-1])
    return b.mesh(name, vertices, faces, material)


def spoke(b, side, face, phase, branch):
    # Shallow V section across each forged spoke picks up daylight on its leading edge.
    stations = [(0.050, 0.000, 0.014, -0.032), (0.100, 0.026, 0.012, -0.021),
                (0.154, 0.072, 0.010, -0.006), (0.211, 0.110, 0.008, 0.0),
                (0.224, 0.117, 0.011, -0.002)]
    vertices = []
    for radius, opening, half_width, depth in stations:
        a = phase + side * (branch * opening + 0.10 * (radius / 0.22))
        for offset, crown in [(-half_width, -0.006), (-0.65 * half_width, 0),
                              (0.55 * half_width, 0.002), (half_width, -0.005),
                              (half_width * 0.72, -0.014), (-half_width * 0.72, -0.014)]:
            vertices.append((side * (face + depth + crown), radius * cos(a) - offset * sin(a),
                             radius * sin(a) + offset * cos(a)))
    faces = []
    for i in range(len(stations) - 1):
        for j in range(6):
            n = (j + 1) % 6
            poly = (6 * i + j, 6 * i + n, 6 * (i + 1) + n, 6 * (i + 1) + j)
            faces.append(poly if side > 0 else poly[::-1])
    b.mesh('Forged spoke', vertices, faces, 'wheel', False)


def build_wheels(b):
    body = b.parent
    # The simulation uses the published rim, section and overall tyre diameters in vehicle-spec.js.
    for name, z, width, radius, rim_width in [('F', 1.238, .273, .325, 9 * .0254),
                                             ('R', -1.238, .299, .341, 10.35 * .0254)]:
        for side in [1, -1]:
            corner = name + ('L' if side > 0 else 'R')
            hub = b.empty('Hub_' + corner, center=(side * (1.810 - width - .015) / 2, radius, z))
            spin = b.empty('Spin_' + corner, parent=hub)
            b.parent = spin
            half, rim = width / 2, rim_width / 2
            tread = [(-rim, .227), (-half * .98, radius - .067), (-half, radius - .039),
                     (-half * .985, radius - .020), (-half * .93, radius - .006),
                     (-half * .80, radius - .001), (-half * .46, radius),
                     (half * .46, radius), (half * .80, radius - .001), (half * .93, radius - .006),
                     (half * .985, radius - .020), (half, radius - .039), (half * .98, radius - .067), (rim, .227)]
            revolve(b, 'Slick tyre', tread, side, 'rubber', 64)
            revolve(b, 'Raised sidewall bead', [(half * .991, radius - .066), (half * .994, radius - .064),
                                                (half * .994, radius - .062)], side, 'sidewall')
            revolve(b, 'Rolled 18 inch rim', [(-rim, .226), (-rim, .210), (rim - .010, .210),
                                               (rim, .216), (rim + .002, .224), (rim, .230),
                                               (rim - .008, .232)], side, 'wheel')
            face = rim - .012
            for i in range(8):
                for branch in [-1, 1]:
                    spoke(b, side, face, pi * i / 4, branch)
            revolve(b, 'Hub flange', [(face - .041, .032), (face - .038, .064),
                                       (face - .031, .070), (face - .024, .054), (face - .022, .031)], side, 'wheel')
            revolve(b, 'Centre lock', [(face - .027, .037), (face - .012, .037), (face - .006, .032),
                                        (face - .006, .016)], side, 'alloy', 12)
            revolve(b, 'Stub axle bore', [(face - .007, .017), (face - .024, .015), (face - .025, .001)],
                    side, 'grille', 16)
            rotor = face - .069
            revolve(b, 'Steel rotor', [(rotor - .019, .077), (rotor - .019, .186), (rotor, .186),
                                        (rotor, .080), (rotor + .007, .073), (rotor + .007, .034)], side, 'rotor')
            for j in range(12):
                a = pi * j / 6
                points = [(side * (rotor + .0014), r * cos(a + d), r * sin(a + d))
                          for r, d in [(.126, 0), (.151, .041), (.177, .103)]]
                b.tube('Rotor slot', points, .0015, 'seam', sides=4)
            b.parent = hub
            b.ellipsoid('Monobloc brake caliper', (side * (rotor - .009), .024, -.152),
                        (.029, .081, .040), 'caliper', 16, 10)
    b.parent = body


def build_cockpit(b):
    # The cockpit floor and wheelhouse backs close the underside and prevent a
    # line of sight to the road through the cabin when the suspension articulates.
    sections = [(-1.78, .55), (-1.58, .58), (-.84, .59), (-.69, .78),
                (.70, .78), (.83, .60), (1.59, .58), (1.94, .54)]
    vertices = [(sign * width, h, z) for z, width in sections
                for sign, h in ((-1, .133), (1, .133), (1, .172), (-1, .172))]
    faces = [(0, 1, 2, 3), tuple(reversed(range(len(vertices) - 4, len(vertices))))]
    for i in range(len(sections) - 1):
        for j in range(4):
            n = (j + 1) % 4
            faces.append((4 * i + j, 4 * (i + 1) + j, 4 * (i + 1) + n, 4 * i + n))
    b.mesh('Composite floor', vertices, faces, 'carbon', False)
    for side in (1, -1):
        for z, radius, height in ((-1.238, .369, .341), (1.238, .354, .325)):
            well = [(side * .559, height + radius * sin(i * pi / 40), z + radius * cos(i * pi / 40))
                    for i in range(41)]
            well += [(side * .559, .153, z - radius), (side * .559, .153, z + radius)]
            b.mesh('Wheelhousing inner bulkhead', well, [tuple(range(len(well)))], 'rubber', False)
        door = [(side * x, y, z) for x, y, z in [
            (.662, .711, .62), (.676, .722, -.55), (.623, .57, -.68),
            (.596, .341, -.61), (.592, .31, .56), (.628, .46, .68)]]
        b.mesh('Inner door card', door, [tuple(range(len(door)))], 'seat', False)
    # Tubes follow the A pillars and main hoop just inboard of the window seals.
    hoop = [(-.595, .31, -.43), (-.588, .92, -.44), (-.522, 1.08, -.43),
            (-.449, 1.129, -.42), (0, 1.148, -.42), (.449, 1.129, -.42),
            (.522, 1.08, -.43), (.588, .92, -.44), (.595, .31, -.43)]
    b.tube('Welded main hoop', hoop, .024, 'alloy', 10)
    for side in (1, -1):
        b.tube('Roof rail and A pillar', [(side * x, h, z) for x, h, z in
               [(.50, 1.095, -.42), (.512, 1.15, -.19), (.505, 1.132, .17),
                (.53, 1.064, .32), (.586, .78, .66), (.59, .37, .76)]], .022, 'alloy')
        b.tube('Rear stays', [(side * .503, 1.085, -.43), (side * .552, .54, -1.29)], .021, 'alloy')
        b.tube('Rear X brace', [(side * .504, 1.08, -.45), (-side * .52, .54, -1.27)], .018, 'alloy')
        b.tube('Door cross', [(side * .57, .35, -.41), (side * .636, .49, .06),
                              (side * .574, .63, .55)], .018, 'alloy')
    b.ellipsoid('Engine bulkhead', (0, .53, -.933), (.645, .163, .35), 'seat')
    b.ellipsoid('Dashboard upper pad', (0, .662, .557), (.649, .091, .234), 'trim')
    b.ellipsoid('Instrument binnacle', (.307, .715, .49), (.190, .098, .134), 'grille')
    b.ellipsoid('Seat cushion', (.29, .35, -.01), (.181, .062, .234), 'seat')
    b.ellipsoid('Bucket seat back', (.29, .55, -.249), (.167, .245, .073), 'seat')
    b.ellipsoid('Head restraint', (.29, .806, -.29), (.105, .13, .07), 'seat')
    for side in (1, -1):
        b.ellipsoid('Seat shoulder bolster', (.29 + side * .148, .60, -.22), (.039, .143, .08), 'trim')
        b.ellipsoid('Lateral head restraint', (.29 + side * .113, .806, -.255), (.033, .055, .098), 'seat')
        b.tube('Shoulder harness', [(.29 + side * .080, .748, -.189), (.29 + side * .061, .59, -.169),
                                     (.29 + side * .05, .445, -.104)], .012, 'red')
    rim = [(.294 + .129 * cos(i * 2 * pi / 36), .712 + .111 * sin(i * 2 * pi / 36),
            .334 - .029 * sin(i * 2 * pi / 36)) for i in range(36)]
    b.tube('Race steering wheel', rim, .016, 'seat', 9, True)
    b.ellipsoid('Wheel switch plate', (.294, .702, .338), (.099, .047, .014), 'carbon')
    b.tube('Steering column', [(.294, .70, .357), (.294, .622, .555)], .029, 'trim')


def build_markings(b):
    from body import side_x
    for side in (1, -1):
        # Lay the outlines onto the door surface. A flat floating placard would clip on the door scallop.
        number = b.text('Door competition number 07', '07', (0, .53, .11), .206, 'ink', horizontal=(0, 0, -side))
        for vertex in number.data.vertices:
            co = vertex.co
            co.x = side * (side_x(co.z, -co.y) + .0026)
        number.data.update()
