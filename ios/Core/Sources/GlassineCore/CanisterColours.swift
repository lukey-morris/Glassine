/// Colours of the films outside the main 32, judged from product photos. The same lines as web/src/canisters.txt in the desktop app.
enum CanisterColours {
    /// Maker and name, then the parts of the label. `two` is the part below the name, and `fade` is what `bg` fades into.
    static let text = #"""
        ADOX CHS 100 II|bg=d9572b|right=f4f4f1
        ADOX CMS 20 II|bg=d9572b|right=f4f4f1
        ADOX Color Mission 200|bg=1f4f47|right=f4f4f1
        ADOX HR-50|bg=d9572b|right=c3c8cc
        ADOX Scala 50|bg=1c1c1e|right=f4f4f1
        ADOX Silvermax 100|bg=d9572b|right=dcd85a
        Argenti ARF+ Reporter|bg=1c1c1e
        Argenti Nanotomic-X|bg=f4f4f1|ink=1c1c1e
        Argenti Pan-X|bg=f4f4f1|ink=1c1c1e
        Argenti Scale-X|bg=f4f4f1|ink=1c1c1e
        Bergger Pancro 400|bg=6d1f2c|spine=f4f4f1
        CatLABS X Film 100 Color|bg=f4f4f1|ink=1c1c1e|spine=3f9a48|right=d8662e
        CatLABS X Film 320 Pro|bg=f4f4f1|ink=1c1c1e|spine=1c1c1e
        CatLABS X Film 320|bg=f4f4f1|ink=1c1c1e
        CatLABS X Film 80|bg=f4f4f1|ink=1c1c1e
        Efke KB 100|bg=1f8a45|two=d9dcdd|num=c22a22
        Efke KB 25|bg=1f8a45|two=d9dcdd|num=8f6a00
        Efke KB 50|bg=1f8a45|two=d9dcdd|num=b8480f
        Ferrania Orto|bg=1f4c96
        Ferrania P30|bg=1c1c1e
        Ferrania P33|bg=1c1c1e|name=f0603c|num=f0603c
        Ferrania Solaris 200|bg=232a63|name=f5a83a|right=d0357f
        Film Photography Project Derev Pan 100|bg=dfe1e0|two=1c1c1e|name=1c1c1e
        Film Photography Project Derev Pan 200|bg=1f7a3c
        Film Photography Project Derev Pan 400|bg=1c1c1e|right=f4f4f1
        Film Photography Project Frankenstein|bg=1c1c1e
        Film Photography Project Low ISO B&W|bg=1c1c1e|name=f3dc2f|num=f3dc2f
        Film Photography Project Retrochrome 400|bg=b5262d|name=f6e2b0|num=f6e2b0
        Film Photography Project Sonic 25|bg=1c1c1e
        Film Photography Project Wolfman|bg=1c1c1e
        Film Photography Project X2|bg=1c1c1e
        Film Washi E|bg=f0ede2|ink=1c1c1e
        Film Washi F|bg=f0ede2|ink=1c1c1e
        Film Washi I|bg=f0ede2|ink=1c1c1e
        Film Washi S|bg=f0ede2|ink=1c1c1e
        Film Washi W|bg=f0ede2|ink=1c1c1e
        Film Washi X|bg=f0ede2|ink=1c1c1e
        Film Washi Y|bg=f0ede2|ink=1c1c1e
        Film Washi Z|bg=f0ede2|ink=1c1c1e
        Flic Film Aurora 400|bg=5fa98c|fade=5a4a8c
        Flic Film Chrome|bg=c9b8cf|fade=e8923f|ink=43206b
        Flic Film Cine Color 200T|bg=3b3fa0|fade=2f7d60
        Flic Film Cine Color 250D|bg=552a8c|fade=d63d86
        Flic Film Cine Color 500T|bg=4c2a86|fade=3a8a34
        Flic Film Cine Color 50D|bg=d9472f|fade=4a2424
        Flic Film Elektra 100|bg=d9486b|fade=ee9a45|ink=1c1c1e
        Flic Film UltraPan 100|bg=78bd6a|fade=ef9440|ink=222a6b
        Flic Film UltraPan 200|bg=78bd6a|fade=ef9440|ink=0f4a26
        Flic Film UltraPan 400|bg=78bd6a|fade=ef9440|ink=7a1414
        Flic Film Wolfen 100|bg=78bd6a|fade=ef9440|ink=1c1c1e
        Flic Film XX-250|bg=3a3a3d|name=ff6a5c|num=ff6a5c
        Holga 400|bg=1c1c1e|two=b9bcc0|num=1c1c1e
        JCH StreetPan 400|bg=e0412b|ink=1c1c1e
        KONO! Alien 200|bg=8cc63f|ink=1c1c1e
        KONO! Donau 6|bg=2b3490
        KONO! Katz 200|bg=cf247c
        KONO! Kolorit 125 Tungsten|bg=7a5a38|two=1c1c1e|num=5cc0e6
        KONO! Kolorit 400 Tungsten|bg=1c1c1e|name=5cc0e6|num=5cc0e6
        KONO! Liebe 200|bg=e2606a|ink=1c1c1e
        KONO! Luft 200|bg=63c4de|ink=1c1c1e
        KONO! Monolit 64|bg=b9bcc0|ink=1c1c1e|name=a81c14
        KONO! Rekorder 100-200|bg=1c1c1e|right=a9a6ae
        KONO! Rotwild 400|bg=c43c2c
        KONO! UFO 200|bg=a39c90|ink=1c1c1e
        Konica Centuria 100|bg=c8283c|two=22409a
        Konica Centuria 200|bg=e87a2c|two=2260b0|name=1c1c1e
        Konica Centuria 400|bg=c42a86|two=2256b4
        Konica Centuria 800|bg=d9c23a|two=223f96|name=1c1c1e
        Konica Infrared 750|bg=1f55ad|right=d23a2e
        Kosmo Foto Agent Shadow 400|bg=1d2333|name=f08a5c|right=d9583a
        Kosmo Foto Mono 100|bg=eadfc6|ink=1c1c1e|spine=3b78b0|right=cf4a35
        Lucky C200|bg=cf222b|spine=1c1c1e|right=f4f4f1
        Lucky C400|bg=cf222b|spine=1c1c1e|right=f4f4f1
        Lucky SHD 100|bg=f4f4f1|two=d3d6d8|ink=1c1c1e|num=2a6b3f|spine=1c1c1e
        Lucky SHD 400|bg=f4f4f1|two=d3d6d8|ink=1c1c1e|num=2a6b3f|spine=1c1c1e
        Optik Oldschool OptiColour 200|bg=ee6b35|ink=1c1c1e|spine=2c9fb8
        Optik Oldschool OptiMono 100|bg=1c1c1e
        Optik Oldschool SantaColor 100|bg=f4f4f1|ink=c4261f|spine=cf2e26
        Optik Oldschool SantaColor 800|bg=f4f4f1|ink=1c1c1e|spine=e0442f
        Oriental Seagull 100|bg=1c1c1e|two=f4f4f1|num=1c1c1e
        Oriental Seagull 400|bg=1c1c1e|two=f4f4f1|num=1c1c1e
        Original Wolfen NC 400|bg=f4f4f1|ink=1c1c1e|right=d63a34
        Original Wolfen NC 500|bg=f4f4f1|ink=1c1c1e|right=2f8fd0
        Original Wolfen NP 100|bg=f4f4f1|ink=1c1c1e|num=1f7f45
        Original Wolfen P 400|bg=f4f4f1|ink=1c1c1e|num=b02a8c|right=b02a8c
        Original Wolfen UN 54|bg=f4f4f1|ink=1c1c1e|right=3f8f3c
        Rera Pan 100S|bg=f4f4f1|ink=1c1c1e|num=c4262a
        Rera Pan 400|bg=f4f4f1|ink=1c1c1e|num=2a3f8a
        Revolog 460nm|bg=8f2f8f
        Revolog 600nm|bg=c0304a
        Revolog Kolor|bg=6a3f9c|fade=2f8f80
        Revolog Kosmos|bg=3358b8
        Revolog Laser|bg=7fcbd0|ink=1c1c1e
        Revolog Plexus|bg=3a3a9c
        Revolog Rasp|bg=f2e463|ink=1c1c1e
        Revolog Snovlox|bg=a9abb2|ink=1c1c1e
        Revolog Streak|bg=a5d0e4|ink=1c1c1e
        Revolog Tesla II|bg=38aee2|ink=1c1c1e
        Revolog Tesla I|bg=3f8fa4|ink=1c1c1e
        Revolog Texture|bg=6cbf7c|ink=1c1c1e
        Revolog Volvox|bg=c9da48|ink=1c1c1e
        Rollei Blackbird|bg=1c1c1e|right=64727d
        Rollei Crossbird|bg=7fb65a|ink=1c1c1e|spine=1c1c1e
        Rollei Infrared 400|bg=1c1c1e|name=f0568c|num=f0568c
        Rollei Ortho 25 Plus|bg=1c1c1e|name=f07a35|num=f07a35
        Rollei Paul & Reinhold|bg=f4f4f1|ink=2f2a8c|right=e8643c
        Rollei RPX 100|bg=1c1c1e|name=a8d93a|num=a8d93a
        Rollei RPX 25|bg=1c1c1e|name=f5d638|num=f5d638
        Rollei RPX 400|bg=1c1c1e|name=f2523f|num=f2523f
        Rollei Redbird|bg=d9431f
        Rollei Retro 400S|bg=c6c9ce|ink=1c1c1e|name=b3231b
        Rollei Retro 80S|bg=c6c9ce|ink=1c1c1e|name=0d6650
        Rollei Superpan 200|bg=c6c9ce|ink=1c1c1e|name=4d2a9c
        SPUR DSX|bg=b4b5b2|ink=1c1c1e
        SPUR Ultra R 800|bg=f4f4f1|ink=1c1c1e|right=2f4a9c
        Shanghai GP3 100|bg=1c1c1e|name=4fb0ea
        Shanghai GP3 400|bg=1c1c1e|name=4fb0ea
        Shanghai Shenguang 400|bg=cf2a20
        Silberra Color 100|bg=7b2d63|two=e0913c|num=1c1c1e
        Silberra Color 160|bg=27409c|two=2c62cc
        Silberra Color 50|bg=5e2630|two=e5a32a|num=1c1c1e
        Silberra Orta 50|bg=8f6a1e|two=a33024
        Silberra Pan 100|bg=2c8743|two=1c1c1e
        Silberra Pan 160|bg=1f7f78|two=1c1c1e
        Silberra Pan 200|bg=2d4a9a|two=1c1c1e
        Silberra Pan 50|bg=cf5a26|two=1c1c1e
        Silberra U200|bg=2456b8|two=1c1c1e
        Silberra U400|bg=5b2f9b|two=1c1c1e
        Svema Color 125|bg=a8242c
        Svema FN 64|bg=1c1c1e
        Svema Foto 100|bg=1c1c1e
        Svema Foto 200|bg=1c1c1e
        Svema Foto 400|bg=1c1c1e
        Ultrafine Finesse 100|bg=f4f4f1|ink=1c1c1e|spine=3f5a3c
        Ultrafine Finesse 400|bg=f4f4f1|ink=1c1c1e|spine=3f5a3c
        Ultrafine Xtreme 100|bg=c4202e|two=d3d6d8|num=1c1c1e
        Ultrafine Xtreme 400|bg=c4202e|two=d3d6d8|num=1c1c1e
        Vibe B&W 100|bg=1c1c1e|right=c3c6ca
        Vibe B&W 400|bg=1c1c1e|right=c3c6ca
        Vibe Photo 400|bg=f4f4f1|ink=2440a0|right=2f4fb8
        Vibe Photo 800|bg=cf4022|right=1c1c1e
        Yodica Andromeda|bg=e03a86|fade=7a1f4c
        Yodica Antares|bg=c4283a|fade=4a2a8c
        Yodica Atlas|bg=5a2f8c|fade=c4452a
        Yodica Pegasus|bg=b8327c|fade=2f8048
        Yodica Polaris|bg=2f7fd0|fade=232a78
        Yodica Sirio|bg=2c7f3c|fade=4a2a8c
        Yodica Vega|bg=6a2f9c|fade=d0522c
        dubblefilm Apollo|bg=6fb4e8|ink=1c1c1e|num=9c2115|spine=ee7434
        dubblefilm Bubblegum|bg=ee9db4|ink=1c1c1e|spine=4fb8b4
        dubblefilm Daily Black & White|bg=1c1c1e|spine=f2d13a
        dubblefilm Daily Color|bg=d6217c|spine=6fc0ea
        dubblefilm Jelly|bg=a9d8e0|fade=e3a0d2|ink=1c1c1e
        dubblefilm Pacific|bg=a9d18e|ink=1c1c1e|spine=dd4a35
        dubblefilm Solar|bg=c9283c|num=f5dc4a|spine=f2cc2e
        dubblefilm Stereo|bg=3d74bd|spine=d0323a
        """#
}
