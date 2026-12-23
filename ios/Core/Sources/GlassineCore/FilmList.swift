// Made by scripts/ios-films.js from server/src/seed.js. Don't edit it here.

enum FilmList {
    /// Maker, name, box ISO, type and process.
    static let text = #"""
        ADOX|CHS 100 II|100|bw|BW
        ADOX|CMS 20 II|20|bw|BW
        ADOX|Color Mission 200|200|colour_neg|C-41
        ADOX|HR-50|50|bw|BW
        ADOX|Scala 50|50|slide|BW
        ADOX|Silvermax 100|100|bw|BW
        Agfa|APX 25|25|bw|BW
        Agfa|Copex Rapid|50|bw|BW
        Agfa|Optima 100|100|colour_neg|C-41
        Agfa|Portrait 160|160|colour_neg|C-41
        Agfa|Precisa CT 100|100|slide|E-6
        Agfa|RSX II 100|100|slide|E-6
        Agfa|Scala 200X|200|slide|BW
        Agfa|Ultra 100|100|colour_neg|C-41
        Agfa|Vista 200|200|colour_neg|C-41
        Agfa|Vista 400|400|colour_neg|C-41
        AgfaPhoto|APX 100|100|bw|BW
        AgfaPhoto|APX 400|400|bw|BW
        AgfaPhoto|Color 400|400|colour_neg|C-41
        AgfaPhoto|Vista Plus 200|200|colour_neg|C-41
        AgfaPhoto|Vista Plus 400|400|colour_neg|C-41
        Argenti|ARF+ Reporter|400|bw|BW
        Argenti|Nanotomic-X|32|bw|BW
        Argenti|Pan-X|100|bw|BW
        Argenti|Scale-X|100|bw|BW
        Bergger|Pancro 400|400|bw|BW
        CatLABS|X Film 80|80|bw|BW
        CatLABS|X Film 100 Color|100|colour_neg|C-41
        CatLABS|X Film 320|320|bw|BW
        CatLABS|X Film 320 Pro|320|bw|BW
        CineStill|50D|50|colour_neg|C-41
        CineStill|400D|400|colour_neg|C-41
        CineStill|800T|800|colour_neg|C-41
        CineStill|BwXX|250|bw|BW
        CineStill|RedRum|200|colour_neg|C-41
        dubblefilm|Apollo|200|colour_neg|C-41
        dubblefilm|Bubblegum|200|colour_neg|C-41
        dubblefilm|Daily Black & White|400|bw|BW
        dubblefilm|Daily Color|400|colour_neg|C-41
        dubblefilm|Jelly|200|colour_neg|C-41
        dubblefilm|Pacific|200|colour_neg|C-41
        dubblefilm|Solar|200|colour_neg|C-41
        dubblefilm|Stereo|200|colour_neg|C-41
        Efke|KB 25|25|bw|BW
        Efke|KB 50|50|bw|BW
        Efke|KB 100|100|bw|BW
        Ferrania|Orto|50|bw|BW
        Ferrania|P30|80|bw|BW
        Ferrania|P33|160|bw|BW
        Ferrania|Solaris 200|200|colour_neg|C-41
        Film Photography Project|Derev Pan 100|100|bw|BW
        Film Photography Project|Derev Pan 200|200|bw|BW
        Film Photography Project|Derev Pan 400|400|bw|BW
        Film Photography Project|Frankenstein|200|bw|BW
        Film Photography Project|Low ISO B&W|6|bw|BW
        Film Photography Project|Retrochrome 400|400|slide|E-6
        Film Photography Project|Sonic 25|25|bw|BW
        Film Photography Project|Wolfman|100|bw|BW
        Film Photography Project|X2|200|bw|BW
        Film Washi|E|3|bw|BW
        Film Washi|F|100|bw|BW
        Film Washi|I|80|bw|BW
        Film Washi|S|50|bw|BW
        Film Washi|W|25|bw|BW
        Film Washi|X|100|colour_neg|C-41
        Film Washi|Y|100|bw|BW
        Film Washi|Z|400|bw|BW
        Flic Film|Aurora 400|400|colour_neg|C-41
        Flic Film|Chrome|100|slide|E-6
        Flic Film|Cine Color 50D|50|colour_neg|ECN-2
        Flic Film|Cine Color 200T|200|colour_neg|ECN-2
        Flic Film|Cine Color 250D|250|colour_neg|ECN-2
        Flic Film|Cine Color 500T|500|colour_neg|ECN-2
        Flic Film|Elektra 100|100|colour_neg|C-41
        Flic Film|UltraPan 100|100|bw|BW
        Flic Film|UltraPan 200|200|bw|BW
        Flic Film|UltraPan 400|400|bw|BW
        Flic Film|Wolfen 100|100|bw|BW
        Flic Film|XX-250|250|bw|BW
        Foma|Fomapan 100|100|bw|BW
        Foma|Fomapan 200|200|bw|BW
        Foma|Fomapan 400|400|bw|BW
        Foma|Fomapan R100|100|slide|BW
        Foma|Ortho 400|400|bw|BW
        Foma|Retropan 320|320|bw|BW
        Fujifilm|200|200|colour_neg|C-41
        Fujifilm|400|400|colour_neg|C-41
        Fujifilm|Astia 100F|100|slide|E-6
        Fujifilm|C200|200|colour_neg|C-41
        Fujifilm|Fujicolor 100|100|colour_neg|C-41
        Fujifilm|Industrial 100|100|colour_neg|C-41
        Fujifilm|Natura 1600|1600|colour_neg|C-41
        Fujifilm|Neopan 400|400|bw|BW
        Fujifilm|Neopan 1600|1600|bw|BW
        Fujifilm|Neopan Acros 100|100|bw|BW
        Fujifilm|Neopan Acros 100 II|100|bw|BW
        Fujifilm|Neopan SS|100|bw|BW
        Fujifilm|Pro 160C|160|colour_neg|C-41
        Fujifilm|Pro 160NS|160|colour_neg|C-41
        Fujifilm|Pro 160S|160|colour_neg|C-41
        Fujifilm|Pro 400H|400|colour_neg|C-41
        Fujifilm|Pro 800Z|800|colour_neg|C-41
        Fujifilm|Provia 100F|100|slide|E-6
        Fujifilm|Provia 400F|400|slide|E-6
        Fujifilm|Provia 400X|400|slide|E-6
        Fujifilm|Sensia 100|100|slide|E-6
        Fujifilm|Sensia 200|200|slide|E-6
        Fujifilm|Sensia 400|400|slide|E-6
        Fujifilm|Superia 100|100|colour_neg|C-41
        Fujifilm|Superia 200|200|colour_neg|C-41
        Fujifilm|Superia 1600|1600|colour_neg|C-41
        Fujifilm|Superia Premium 400|400|colour_neg|C-41
        Fujifilm|Superia Reala 100|100|colour_neg|C-41
        Fujifilm|Superia Venus 800|800|colour_neg|C-41
        Fujifilm|Superia X-TRA 400|400|colour_neg|C-41
        Fujifilm|Superia X-TRA 800|800|colour_neg|C-41
        Fujifilm|T64|64|slide|E-6
        Fujifilm|Velvia 50|50|slide|E-6
        Fujifilm|Velvia 100|100|slide|E-6
        Fujifilm|Velvia 100F|100|slide|E-6
        Harman|Phoenix 200|200|colour_neg|C-41
        Harman|Phoenix II 200|200|colour_neg|C-41
        Harman|Red 125|125|colour_neg|C-41
        Harman|Switch Azure 125|125|colour_neg|C-41
        Holga|400|400|bw|BW
        Ilford|Delta 100|100|bw|BW
        Ilford|Delta 400|400|bw|BW
        Ilford|Delta 3200|3200|bw|BW
        Ilford|FP4 Plus|125|bw|BW
        Ilford|HP5 Plus|400|bw|BW
        Ilford|Ilfocolor 400 Plus|400|colour_neg|C-41
        Ilford|Ortho Plus|80|bw|BW
        Ilford|Pan 100|100|bw|BW
        Ilford|Pan 400|400|bw|BW
        Ilford|Pan F Plus|50|bw|BW
        Ilford|SFX 200|200|bw|BW
        Ilford|XP2 Super|400|bw|C-41
        JCH|StreetPan 400|400|bw|BW
        Kentmere|Pan 100|100|bw|BW
        Kentmere|Pan 200|200|bw|BW
        Kentmere|Pan 400|400|bw|BW
        Kodak|BW400CN|400|bw|C-41
        Kodak|ColorPlus 200|200|colour_neg|C-41
        Kodak|Double-X 5222|250|bw|BW
        Kodak|Ektachrome 64|64|slide|E-6
        Kodak|Ektachrome 200|200|slide|E-6
        Kodak|Ektachrome E100|100|slide|E-6
        Kodak|Ektachrome E100G|100|slide|E-6
        Kodak|Ektachrome E100GX|100|slide|E-6
        Kodak|Ektachrome E100VS|100|slide|E-6
        Kodak|Ektacolor Pro 160|160|colour_neg|C-41
        Kodak|Ektacolor Pro 400|400|colour_neg|C-41
        Kodak|Ektacolor Pro 800|800|colour_neg|C-41
        Kodak|Ektar 25|25|colour_neg|C-41
        Kodak|Ektar 100|100|colour_neg|C-41
        Kodak|Elite Chrome 100|100|slide|E-6
        Kodak|Elite Chrome 200|200|slide|E-6
        Kodak|Elite Chrome 400|400|slide|E-6
        Kodak|Gold 200|200|colour_neg|C-41
        Kodak|High Speed Infrared HIE|400|bw|BW
        Kodak|Kodacolor 100|100|colour_neg|C-41
        Kodak|Kodacolor 200|200|colour_neg|C-41
        Kodak|Panatomic-X|32|bw|BW
        Kodak|Plus-X 125|125|bw|BW
        Kodak|Portra 160|160|colour_neg|C-41
        Kodak|Portra 160NC|160|colour_neg|C-41
        Kodak|Portra 160VC|160|colour_neg|C-41
        Kodak|Portra 400|400|colour_neg|C-41
        Kodak|Portra 400NC|400|colour_neg|C-41
        Kodak|Portra 400VC|400|colour_neg|C-41
        Kodak|Portra 800|800|colour_neg|C-41
        Kodak|ProImage 100|100|colour_neg|C-41
        Kodak|Royal Gold 100|100|colour_neg|C-41
        Kodak|Royal Gold 400|400|colour_neg|C-41
        Kodak|T-Max 100|100|bw|BW
        Kodak|T-Max 400|400|bw|BW
        Kodak|T-Max P3200|3200|bw|BW
        Kodak|Technical Pan|25|bw|BW
        Kodak|Tri-X 320|320|bw|BW
        Kodak|Tri-X 400|400|bw|BW
        Kodak|UltraMax 400|400|colour_neg|C-41
        Kodak|UltraMax 800|800|colour_neg|C-41
        Kodak|Verichrome Pan|125|bw|BW
        Kodak|Vision3 50D|50|colour_neg|ECN-2
        Kodak|Vision3 200T|200|colour_neg|ECN-2
        Kodak|Vision3 250D|250|colour_neg|ECN-2
        Kodak|Vision3 500T|500|colour_neg|ECN-2
        Konica|Centuria 100|100|colour_neg|C-41
        Konica|Centuria 200|200|colour_neg|C-41
        Konica|Centuria 400|400|colour_neg|C-41
        Konica|Centuria 800|800|colour_neg|C-41
        Konica|Infrared 750|32|bw|BW
        KONO!|Alien 200|200|colour_neg|C-41
        KONO!|Donau 6|6|colour_neg|C-41
        KONO!|Katz 200|200|colour_neg|C-41
        KONO!|Kolorit 125 Tungsten|125|colour_neg|C-41
        KONO!|Kolorit 400 Tungsten|400|colour_neg|C-41
        KONO!|Liebe 200|200|colour_neg|C-41
        KONO!|Luft 200|200|colour_neg|C-41
        KONO!|Monolit 64|64|bw|BW
        KONO!|Rekorder 100-200|100|bw|BW
        KONO!|Rotwild 400|400|colour_neg|C-41
        KONO!|UFO 200|200|colour_neg|C-41
        Kosmo Foto|Agent Shadow 400|400|bw|BW
        Kosmo Foto|Mono 100|100|bw|BW
        Lomography|Babylon Kino|13|bw|BW
        Lomography|Berlin Kino 400|400|bw|BW
        Lomography|Color Negative 100|100|colour_neg|C-41
        Lomography|Color Negative 400|400|colour_neg|C-41
        Lomography|Color Negative 800|800|colour_neg|C-41
        Lomography|Color Tiger 200|200|colour_neg|C-41
        Lomography|Earl Grey 100|100|bw|BW
        Lomography|Fantome Kino|8|bw|BW
        Lomography|Lady Grey 400|400|bw|BW
        Lomography|Lobster Redscale 200|200|colour_neg|C-41
        Lomography|LomoChrome Classicolor 200|200|colour_neg|C-41
        Lomography|LomoChrome Color '92|400|colour_neg|C-41
        Lomography|LomoChrome Metropolis XR 100-400|400|colour_neg|C-41
        Lomography|LomoChrome Purple XR 100-400|400|colour_neg|C-41
        Lomography|LomoChrome Turquoise XR 100-400|400|colour_neg|C-41
        Lomography|Orca 100|100|bw|BW
        Lomography|Potsdam Kino 100|100|bw|BW
        Lomography|Redscale XR 50-200|200|colour_neg|C-41
        Lucky|C200|200|colour_neg|C-41
        Lucky|C400|400|colour_neg|C-41
        Lucky|SHD 100|100|bw|BW
        Lucky|SHD 400|400|bw|BW
        Optik Oldschool|OptiColour 200|200|colour_neg|C-41
        Optik Oldschool|OptiMono 100|100|bw|BW
        Optik Oldschool|SantaColor 100|100|colour_neg|C-41
        Optik Oldschool|SantaColor 800|800|colour_neg|C-41
        Oriental|Seagull 100|100|bw|BW
        Oriental|Seagull 400|400|bw|BW
        Original Wolfen|NC 400|400|colour_neg|C-41
        Original Wolfen|NC 500|400|colour_neg|C-41
        Original Wolfen|NP 100|100|bw|BW
        Original Wolfen|P 400|400|bw|BW
        Original Wolfen|UN 54|100|bw|BW
        Rera|Pan 100S|100|bw|BW
        Rera|Pan 400|400|bw|BW
        Revolog|460nm|200|colour_neg|C-41
        Revolog|600nm|200|colour_neg|C-41
        Revolog|Kolor|200|colour_neg|C-41
        Revolog|Kosmos|200|colour_neg|C-41
        Revolog|Laser|200|colour_neg|C-41
        Revolog|Plexus|200|colour_neg|C-41
        Revolog|Rasp|200|colour_neg|C-41
        Revolog|Snovlox|200|bw|BW
        Revolog|Streak|200|colour_neg|C-41
        Revolog|Tesla I|200|colour_neg|C-41
        Revolog|Tesla II|200|colour_neg|C-41
        Revolog|Texture|200|colour_neg|C-41
        Revolog|Volvox|200|colour_neg|C-41
        Rollei|Blackbird|100|bw|BW
        Rollei|Crossbird|200|slide|E-6
        Rollei|Infrared 400|400|bw|BW
        Rollei|Ortho 25 Plus|25|bw|BW
        Rollei|Paul & Reinhold|640|bw|BW
        Rollei|Redbird|400|colour_neg|C-41
        Rollei|Retro 80S|80|bw|BW
        Rollei|Retro 400S|400|bw|BW
        Rollei|RPX 25|25|bw|BW
        Rollei|RPX 100|100|bw|BW
        Rollei|RPX 400|400|bw|BW
        Rollei|Superpan 200|200|bw|BW
        Shanghai|GP3 100|100|bw|BW
        Shanghai|GP3 400|400|bw|BW
        Shanghai|Shenguang 400|400|colour_neg|C-41
        Silberra|Color 50|50|colour_neg|C-41
        Silberra|Color 100|100|colour_neg|C-41
        Silberra|Color 160|160|colour_neg|C-41
        Silberra|Orta 50|50|bw|BW
        Silberra|Pan 50|50|bw|BW
        Silberra|Pan 100|100|bw|BW
        Silberra|Pan 160|160|bw|BW
        Silberra|Pan 200|200|bw|BW
        Silberra|U200|200|bw|BW
        Silberra|U400|400|bw|BW
        SPUR|DSX|32|bw|BW
        SPUR|Ultra R 800|6|bw|BW
        Svema|Color 125|125|colour_neg|C-41
        Svema|FN 64|64|bw|BW
        Svema|Foto 100|100|bw|BW
        Svema|Foto 200|200|bw|BW
        Svema|Foto 400|400|bw|BW
        Ultrafine|Finesse 100|100|bw|BW
        Ultrafine|Finesse 400|400|bw|BW
        Ultrafine|Xtreme 100|100|bw|BW
        Ultrafine|Xtreme 400|400|bw|BW
        Vibe|B&W 100|100|bw|BW
        Vibe|B&W 400|400|bw|BW
        Vibe|Photo 400|400|colour_neg|C-41
        Vibe|Photo 800|800|colour_neg|C-41
        Yodica|Andromeda|400|colour_neg|C-41
        Yodica|Antares|400|colour_neg|C-41
        Yodica|Atlas|400|colour_neg|C-41
        Yodica|Pegasus|400|colour_neg|C-41
        Yodica|Polaris|400|colour_neg|C-41
        Yodica|Sirio|400|colour_neg|C-41
        Yodica|Vega|400|colour_neg|C-41
        """#
}
